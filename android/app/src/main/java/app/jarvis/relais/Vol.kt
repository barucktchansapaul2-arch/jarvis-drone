package app.jarvis.relais

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot

/** Ce que le kit DJI sait faire. Chaque action répond plus tard : null si réussie, sinon la raison. */
interface Commandes {
    fun activer(fin: (String?) -> Unit)
    fun desactiver(fin: (String?) -> Unit)
    fun decoller(fin: (String?) -> Unit)
    fun arreterDecollage(fin: (String?) -> Unit)
    fun atterrir(fin: (String?) -> Unit)
    fun arreterAtterrissage(fin: (String?) -> Unit)
    fun confirmerAtterrissage(fin: (String?) -> Unit)
    fun vitesses(v: Vitesses)
    fun nacelle(degresParSeconde: Double)
}

enum class ModeVol { NORMAL, DECOLLAGE, ATTERRISSAGE, AUTRE }

/** Qui pilote. RENDUE : demandé au drone, pas encore confirmé. */
enum class Main { HUMAIN, DEMANDEE, JARVIS, RENDUE }

/**
 * Toute la logique de vol native : qui a la main, décollage, atterrissage, qualité des mesures.
 * Aucune dépendance Android ni DJI. [battement] est appelé toutes les 50 ms.
 */
class Vol(private val cmd: Commandes, private val garde: Garde, private val dire: (String) -> Unit) {
    companion object {
        const val PAUSE = "Appuie sur PAUSE sur la télécommande"
        const val BATTERIE_DECOLLAGE = 30 // %
        const val BATTERIE_VIDE = 5 // %
        private const val GPS_DECOLLAGE = 4 // sur 5
        private const val GPS_VOL = 3
        private const val ESSAI = 500L // ms entre deux essais d'une action importante
        private const val INQUIET = 1500L // ms sans succès avant de prévenir
        private const val SILENCE = 1500L // ms sans attitude : liaison avec le drone perdue
        private const val FIGEE = 1500L // ms sans changement alors que le drone bouge
        private const val SANS_EFFET = 3000L // ms à commander un mouvement sans que rien ne change
        private const val SAUT = 25.0 // m/s : au-delà, la position est fausse
        private const val DECOLLAGE_MAX = 12000L // ms
        private const val INSISTER = 3000L // ms à répéter une annulation de décollage
        private const val ANNULATION_MIN = 6000L // ms : un décollage demandé peut partir en retard
        private const val RAYON_TERRE = 6371000.0
    }

    // ---------- Ce que dit le drone ----------
    private data class Lieu(val lat: Double, val lon: Double, val t: Long)

    private var pret = false
    private var relie = false
    private var lieu: Lieu? = null
    private var maison: Lieu? = null
    private var maisonFixee = false
    private var origine: Lieu? = null // position au démarrage des moteurs, fixe pendant tout le vol
    private var altitude: Double? = null
    private var altitudeA = 0L
    private var deplaceA = 0L // dernier changement de latitude ou longitude
    private var sautA = Long.MIN_VALUE / 2
    private var vitesse: Triple<Double, Double, Double>? = null // est, nord, haut
    private var bougeDepuis: Long? = null // à plus de 0,5 m/s, à l'horizontale
    private var grimpeDepuis: Long? = null // idem en hauteur
    private var attitudeA = Long.MIN_VALUE / 2
    private var cap: Double? = null
    private var nacelle: Double? = null
    private var batterie: Int? = null
    private var moteurs: Boolean? = null
    private var enVol = false
    private var mode = ModeVol.NORMAL
    private var modeA = 0L
    private var gps = 0
    private var boussoleEnErreur = false
    private var confirmationDemandee = false

    @Synchronized fun noterPret() { pret = true }
    @Synchronized fun noterLiaison(oui: Boolean, t: Long) {
        relie = oui
        if (!oui) rendre("Drone débranché", t)
    }
    @Synchronized fun noterLieu(lat: Double, lon: Double, haut: Double, t: Long) {
        if (haut.isFinite() && haut != altitude) { altitude = haut; altitudeA = t }
        if (!lat.isFinite() || !lon.isFinite() || (lat == 0.0 && lon == 0.0)) { lieu = null; return }
        val avant = lieu
        if (avant != null && avant.lat == lat && avant.lon == lon) return
        val neuf = Lieu(lat, lon, t)
        if (avant != null) {
            val (e, n) = ecart(avant, neuf)
            if (hypot(e, n) > SAUT * maxOf(0.2, (t - avant.t) / 1000.0)) sautA = t
        }
        lieu = neuf
        deplaceA = t
    }
    @Synchronized fun noterMaison(lat: Double, lon: Double, t: Long) {
        if (lat.isFinite() && lon.isFinite() && (lat != 0.0 || lon != 0.0)) maison = Lieu(lat, lon, t)
    }
    @Synchronized fun noterMaisonFixee(oui: Boolean) { maisonFixee = oui }
    @Synchronized fun noterVitesse(est: Double, nord: Double, haut: Double, t: Long) {
        vitesse = Triple(est, nord, haut)
        bougeDepuis = if (hypot(est, nord) > 0.5) bougeDepuis ?: t else null
        grimpeDepuis = if (abs(haut) > 0.5) grimpeDepuis ?: t else null
    }
    @Synchronized fun noterCap(degres: Double, t: Long) {
        attitudeA = t
        cap = degres.takeIf { it.isFinite() }?.let { (it % 360 + 360) % 360 }
    }
    @Synchronized fun noterNacelle(degres: Double?) { nacelle = degres?.takeIf { it.isFinite() } }
    @Synchronized fun noterBatterie(pourcent: Int?) { batterie = pourcent }
    @Synchronized fun noterGps(niveau: Int) { gps = niveau }
    @Synchronized fun noterBoussole(erreur: Boolean) { boussoleEnErreur = erreur }
    @Synchronized fun noterConfirmation(demandee: Boolean) { confirmationDemandee = demandee }
    @Synchronized fun noterEnVol(oui: Boolean) { enVol = oui }
    @Synchronized fun noterMoteurs(tournent: Boolean?) {
        if (tournent == true && moteurs != true) {
            // Application ouverte en plein vol : seul le point de départ de DJI est connu.
            // Après une coupure, l'origine du vol ne change pas.
            origine = if (moteurs == false) lieu else origine ?: maison
        }
        if (tournent == false) {
            origine = null
            figeeA = null
            atterrissage = false
            annulerAtterrissage = false
        }
        moteurs = tournent
    }
    @Synchronized fun noterMode(m: ModeVol, t: Long) {
        if (m != mode) modeA = t
        mode = m
        if (main != Main.JARVIS || !enVol) return
        // Retour automatique DJI, perte du GPS, sélecteur de la télécommande… : ce n'est plus à Jarvis de piloter.
        if (m == ModeVol.AUTRE || (m == ModeVol.ATTERRISSAGE && !atterrissage)) rendre("Le drone a changé de mode", t)
    }

    // ---------- Qui pilote ----------
    @Volatile var main = Main.HUMAIN
        private set
    private var demande = 0 // une demande périmée n'est jamais honorée
    private var renduA = 0L
    private var essaiRenduA = 0L
    private var inquiet = false
    private var raisonRendue = ""
    private var priseA = 0L
    private var pilotageActif: Boolean? = null // null : pas encore annoncé depuis la prise de main
    private var numeroRendu = 0

    /** Seulement sur un geste de l'utilisateur, sur ce téléphone. */
    @Synchronized fun prendre(t: Long) {
        when {
            !pret -> return dire("Le kit DJI n’est pas prêt")
            !relie -> return dire("Le drone n’est pas relié")
            main == Main.RENDUE -> return dire(PAUSE)
            main != Main.HUMAIN -> return
            moteurs == true && mode == ModeVol.AUTRE -> return dire("Mets le sélecteur de la télécommande sur N, puis réessaie")
        }
        garde.debloquer()
        main = Main.DEMANDEE
        val numero = ++demande
        cmd.activer { erreur -> activee(numero, erreur, t) }
    }

    @Synchronized private fun activee(numero: Int, erreur: String?, t: Long) {
        if (numero != demande || main != Main.DEMANDEE) {
            // L'utilisateur est parti entre-temps : le drone ne doit pas rester à Jarvis.
            if (erreur == null && main != Main.JARVIS) commencerARendre("Tu as la main", t)
            return
        }
        if (erreur != null) {
            main = Main.HUMAIN
            return dire("Refusé par le drone : $erreur")
        }
        garde.nouvelleMain()
        main = Main.JARVIS
        priseA = derniereHeure
        pilotageActif = null
        dire("Jarvis a la main")
    }

    /** Rend les manettes à l'humain, et insiste jusqu'à ce que le drone confirme. */
    @Synchronized fun rendre(raison: String, t: Long) {
        if (main == Main.HUMAIN || main == Main.RENDUE) return
        commencerARendre(raison, t)
    }

    private fun commencerARendre(raison: String, t: Long) {
        demande++
        numeroRendu++
        main = Main.RENDUE
        // L'atterrissage éventuel continue, mais il n'appartient plus à Jarvis.
        atterrissage = false
        annulerAtterrissage = false
        renduA = t
        inquiet = false
        raisonRendue = raison
        dire("$raison. Je te rends la main…")
        essayerDeRendre(t)
    }

    private fun essayerDeRendre(t: Long) {
        essaiRenduA = t
        arreterNacelle()
        val numero = numeroRendu
        cmd.desactiver { erreur -> rendue(numero, erreur) }
    }

    @Synchronized private fun rendue(numero: Int, erreur: String?) {
        if (numero != numeroRendu || main != Main.RENDUE || erreur != null) return
        main = Main.HUMAIN
        dire("$raisonRendue. Tu as la main")
    }

    /** Le drone annonce que le pilotage par l'application est actif ou non. */
    @Synchronized fun noterPilotage(actif: Boolean, t: Long) {
        pilotageActif = actif
        verifierPilotage(t)
    }

    private fun verifierPilotage(t: Long) {
        // Juste après la prise de main, l'état précédent peut encore arriver : on revérifie un peu plus tard.
        if (pilotageActif == false && main == Main.JARVIS && t - priseA > ESSAI) rendre("La télécommande a repris la main", t)
    }

    // ---------- Décollage et atterrissage ----------
    private var decollage = false
    private var decollageA = 0L
    private var annulerDecollage = false
    private var annuleA = 0L
    private var numeroDecollage = 0
    private var essaiAnnulationA = 0L
    private var atterrissage = false
    private var annulerAtterrissage = false
    private var annulationA = 0L
    private var essaiConfirmationA = 0L
    private var essaiAtterrissageA = Long.MIN_VALUE / 2
    private var descente = false // le drone a bien commencé à se poser
    private var videDepuis: Long? = null // une seule mesure à 0 % ne suffit pas
    private val batterieVide get() = videDepuis?.let { derniereHeure - it >= FIGEE } ?: false
    private var echec: String? = null

    private fun empechement(): String? = when {
        !pret -> "Le kit DJI n’est pas prêt"
        !relie -> "Le drone n’est pas relié"
        garde.blocage != null -> garde.blocage
        moteurs == null -> "Je ne connais pas l’état des moteurs"
        boussoleEnErreur -> "La boussole du drone a un problème"
        gps < GPS_DECOLLAGE || lieu == null -> "J’attends un bon signal GPS"
        !maisonFixee -> "J’attends que le drone note son point de départ"
        (batterie ?: 0) < BATTERIE_DECOLLAGE -> "Batterie trop faible pour décoller"
        else -> null
    }

    @Synchronized fun decoller(t: Long) {
        echec = when {
            main != Main.JARVIS -> "Touche d’abord « Donner la main à Jarvis »"
            garde.arretEnAttente -> "Décollage annulé par l’arrêt"
            annulerDecollage -> "J’annule le décollage précédent, réessaie dans quelques secondes"
            moteurs == true -> "Les moteurs tournent déjà"
            else -> empechement()
        }
        if (echec != null || decollage) return
        decollage = true
        decollageA = t
        val numero = ++numeroDecollage
        cmd.decoller { erreur -> if (erreur != null) decollageRefuse(numero, erreur) }
    }

    /** Une erreur ne prouve pas que le drone ne partira pas (délai dépassé) : on annule pour de bon. */
    @Synchronized private fun decollageRefuse(numero: Int, erreur: String) {
        if (numero != numeroDecollage) return
        echec = "Le drone refuse de décoller : $erreur"
        interrompreDecollage(derniereHeure)
    }

    /** Sans condition sur les mesures : se poser doit toujours rester possible. */
    @Synchronized fun atterrir() {
        if (garde.arretEnAttente) return
        lancerAtterrissage()
    }

    private fun lancerAtterrissage() {
        if (main != Main.JARVIS || atterrissage || moteurs == false) return
        if (derniereHeure - essaiAtterrissageA < ESSAI) return
        essaiAtterrissageA = derniereHeure
        atterrissage = true
        annulerAtterrissage = false
        cmd.atterrir { erreur -> if (erreur != null) atterrissageRefuse(erreur) }
    }

    @Synchronized private fun atterrissageRefuse(erreur: String) {
        atterrissage = false
        dire("Le drone refuse d’atterrir : $erreur")
    }

    /** STOP : annule aussi un décollage demandé mais pas encore parti, ou un atterrissage. */
    @Synchronized fun interrompre(t: Long) {
        interrompreDecollage(t)
        if (atterrissage && !annulerAtterrissage && !batterieVide) {
            annulerAtterrissage = true
            annulationA = t
            inquiet = false
            essayerAnnulerAtterrissage(t)
        }
    }

    @Synchronized fun interrompreDecollage(t: Long) {
        if (annulerDecollage || !decollageEnCours) return
        if (!decollage) { decollage = true; decollageA = t }
        annulerDecollage = true
        annuleA = t
        essayerAnnulerDecollage(t)
    }

    /** Le drone décolle, quoi que le kit ait répondu. */
    private val decollageEnCours get() = decollage ||
        (main == Main.JARVIS && !atterrissage && (mode == ModeVol.DECOLLAGE || (moteurs == true && !enVol)))

    private fun essayerAnnulerDecollage(t: Long) {
        essaiAnnulationA = t
        cmd.arreterDecollage { }
    }

    private fun essayerAnnulerAtterrissage(t: Long) {
        essaiAnnulationA = t
        cmd.arreterAtterrissage { erreur -> if (erreur == null) atterrissageAnnule() }
    }

    @Synchronized private fun atterrissageAnnule() {
        if (!annulerAtterrissage) return
        annulerAtterrissage = false
        atterrissage = false
    }

    /** Message honnête après un appui sur STOP. */
    @Synchronized fun messageStop(): String = when {
        main == Main.HUMAIN -> "Tu as déjà la main. Pour arrêter le drone : $PAUSE"
        main != Main.JARVIS -> PAUSE
        batterieVide -> "Batterie vide : le drone doit se poser. $PAUSE pour l’arrêter"
        decollageEnCours || atterrissage -> "J’annule. Si le drone continue : $PAUSE"
        else -> "Arrêt demandé, le drone reste sur place"
    }

    // ---------- Mesures ----------
    private var commandeDepuis: Long? = null // depuis quand un vrai déplacement est demandé
    private var figeeA: Long? = null // mouvement demandé sans aucun effet mesuré ; tient jusqu'au prochain changement

    private fun surveillerEffet(t: Long) {
        val change = maxOf(deplaceA, altitudeA)
        val depuis = commandeDepuis
        if (depuis != null && t - depuis > SANS_EFFET && t - change > SANS_EFFET) figeeA = figeeA ?: t
        figeeA?.let { if (change > it) figeeA = null }
    }

    private fun ecart(de: Lieu, a: Lieu): Pair<Double, Double> {
        val est = Math.toRadians(a.lon - de.lon) * RAYON_TERRE * cos(Math.toRadians(de.lat))
        return est to Math.toRadians(a.lat - de.lat) * RAYON_TERRE
    }

    /** Position et vitesse si elles sont crédibles, sinon null : le drone reste alors sur place. */
    private fun mesures(t: Long): Mesures? {
        if (!relie) return null
        when (moteurs) {
            null -> return null
            false -> return Mesures(0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
            true -> Unit
        }
        val ici = lieu ?: return null
        val depart = origine ?: return null
        val haut = altitude ?: return null
        val (ve, vn, vh) = vitesse ?: return null
        if (listOf(ve, vn, vh).any { !it.isFinite() }) return null
        if (gps < GPS_VOL || t - attitudeA > SILENCE || t - sautA < SILENCE) return null
        // Chaque mesure doit suivre le mouvement : une position figée est plus dangereuse qu'absente.
        bougeDepuis?.let { if (t - maxOf(it, deplaceA) > FIGEE) return null }
        grimpeDepuis?.let { if (t - maxOf(it, altitudeA) > FIGEE) return null }
        if (figeeA != null) return null
        val (x, y) = ecart(depart, ici)
        return Mesures(x, y, haut, ve, vn, vh)
    }

    /** État pour la page. Une mesure absente vaut « illisible ». */
    @Synchronized fun lecture(t: Long): Map<String, Any> = buildMap {
        mesures(t)?.let { put("x", it.x); put("y", it.y); put("z", it.z); put("vx", it.vx); put("vy", it.vy); put("vz", it.vz) }
        cap?.let { put("cap", it) }
        nacelle?.let { put("nacelle", it) }
        batterie?.let { put("batterie", it) }
        moteurs?.let { put("moteurs", it) }
        put("main", main == Main.JARVIS)
        put("atterrissage", atterrissage)
        (if (moteurs == true) garde.blocage else empechement())?.let { put("probleme", it) }
        echec?.let { put("echec", it) }
    }

    // ---------- Toutes les 50 ms ----------
    private var derniereHeure = 0L

    @Synchronized fun battement(t: Long) {
        derniereHeure = t
        videDepuis = if ((batterie ?: 100) <= BATTERIE_VIDE) videDepuis ?: t else null
        verifierPilotage(t)
        suivreDecollage(t)
        suivreAtterrissage(t)
        if (main == Main.RENDUE) {
            if (t - essaiRenduA >= ESSAI) essayerDeRendre(t)
            if (!inquiet && t - renduA >= INQUIET) { inquiet = true; dire(PAUSE) }
        }
        if (main != Main.JARVIS) { commandeDepuis = null; return }
        if (garde.abandonnee(t)) return rendre("Jarvis ne répond plus", t)
        // Dernier recours, même après un STOP : mieux vaut se poser que tomber.
        if (enVol && batterieVide) lancerAtterrissage()

        surveillerEffet(t)
        val v = garde.sortie(mesures(t), t)
        garde.blocage?.let { return rendre(it, t) }
        tournerNacelle(v.nacelle)
        commandeDepuis = if (hypot(v.x, v.y) > 0.8 || abs(v.z) > 0.8) commandeDepuis ?: t else null
        // Pendant un décollage ou un atterrissage automatique, des vitesses le couperaient.
        if (!enVol || decollage || atterrissage || mode != ModeVol.NORMAL) return
        cmd.vitesses(v)
    }

    private fun suivreDecollage(t: Long) {
        if (!decollage) return
        val age = t - decollageA
        val enCours = mode == ModeVol.DECOLLAGE || (moteurs == true && !enVol)
        if (annulerDecollage) {
            // L'ordre peut encore être en route : on insiste tant que le décollage peut partir.
            val depuis = t - annuleA
            if ((enCours || age < ANNULATION_MIN || depuis < INSISTER) && depuis < DECOLLAGE_MAX) {
                if (t - essaiAnnulationA >= ESSAI / 2) essayerAnnulerDecollage(t)
                return
            }
        } else {
            val parti = enVol && !enCours && (altitude ?: 0.0) > 0.6
            if (!parti && age < DECOLLAGE_MAX) return
        }
        decollage = false
        annulerDecollage = false
    }

    private fun suivreAtterrissage(t: Long) {
        if (!atterrissage) { descente = false; return }
        if (mode == ModeVol.ATTERRISSAGE) descente = true
        // Annulation réussie, atterrissage interrompu par le drone, ou jamais commencé : le mode le dit.
        val hors = if (mode == ModeVol.ATTERRISSAGE) 0L else t - maxOf(modeA, if (annulerAtterrissage) annulationA else essaiAtterrissageA)
        if (hors > if (annulerAtterrissage || descente) 1000L else 5000L) {
            atterrissage = false
            annulerAtterrissage = false
            descente = false
            return
        }
        if (annulerAtterrissage) {
            if (t - essaiAnnulationA >= ESSAI) essayerAnnulerAtterrissage(t)
            if (!inquiet && t - annulationA >= INQUIET) { inquiet = true; dire("Le drone descend encore. $PAUSE") }
        } else if (confirmationDemandee && main == Main.JARVIS && t - essaiConfirmationA >= ESSAI) {
            essaiConfirmationA = t
            cmd.confirmerAtterrissage { }
        }
    }

    // L'arrêt est répété : un seul message perdu laisserait la caméra tourner.
    private var arretsNacelle = 0
    private fun tournerNacelle(vitesse: Double) {
        if (vitesse != 0.0) arretsNacelle = 4 else if (arretsNacelle-- <= 0) { arretsNacelle = 0; return }
        cmd.nacelle(vitesse)
    }
    private fun arreterNacelle() {
        if (arretsNacelle > 0) { arretsNacelle--; cmd.nacelle(0.0) }
    }
}
