package app.jarvis.relais

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sqrt

/** Vitesses dans le repère du sol : x = est, y = nord, z = haut (m/s), cap et nacelle en °/s. */
data class Vitesses(val x: Double, val y: Double, val z: Double, val cap: Double, val nacelle: Double) {
    val nulle get() = x == 0.0 && y == 0.0 && z == 0.0 && cap == 0.0 && nacelle == 0.0
    fun finies() = listOf(x, y, z, cap, nacelle).all { it.isFinite() }

    companion object { val NULLES = Vitesses(0.0, 0.0, 0.0, 0.0, 0.0) }
}

/** Position par rapport au décollage et vitesse mesurée, même repère. */
data class Mesures(val x: Double, val y: Double, val z: Double, val vx: Double, val vy: Double, val vz: Double)

/**
 * Dernier rempart avant le drone, indépendant de la page web.
 * Tout ce qui part vers le drone sort de [sortie]. Aucune dépendance Android : testé seul.
 */
class Garde {
    companion object {
        const val FRAICHEUR = 400L // ms : au-delà, la page ne répond plus, vitesses nulles
        const val ABANDON = 5000L // ms sans page : on rend la main à la télécommande
        const val VITESSE_MAX = 4.5 // m/s, un peu au-dessus du pilote (4)
        const val ANGLE_MAX = 60.0 // °/s
        const val HAUTEUR_MAX = 62.0 // m, un peu au-dessus du pilote (60)
        const val DISTANCE_MAX = 103.0 // m, un peu au-dessus du pilote (100)
        const val DELAI_SENS = 1200L // ms à partir dans un mauvais sens avant l'arrêt
        const val VITESSE_SENS = 0.8 // m/s : en dessous, la direction n'est pas significative
    }

    private var voulues = Vitesses.NULLES
    private var recuA = Long.MIN_VALUE / 2
    private var arretDemande = 0
    private var arretPris = 0
    private var mauvaisSensDepuis: Long? = null
    private var raison: String? = null

    /** Raison d'un arrêt décidé ici, à montrer à l'utilisateur ; tient jusqu'à [debloquer]. */
    val blocage: String? @Synchronized get() = raison

    @Synchronized fun commander(v: Vitesses, t: Long) {
        recuA = t
        voulues = if (v.finies()) borner(v) else Vitesses.NULLES
    }

    /** STOP natif : rien ne repart avant que la page ait confirmé ce numéro. */
    @Synchronized fun arreter(): Int {
        voulues = Vitesses.NULLES
        return ++arretDemande
    }

    /** Vrai tant que la page n'a pas pris en compte le dernier STOP natif. */
    val arretEnAttente: Boolean @Synchronized get() = arretPris < arretDemande

    /** L'utilisateur vient de donner la main : les STOP d'avant sont soldés, même si leur page n'existe plus. */
    @Synchronized fun nouvelleMain() {
        voulues = Vitesses.NULLES
        arretPris = arretDemande
    }

    @Synchronized fun confirmer(numero: Int) {
        arretPris = maxOf(arretPris, minOf(numero, arretDemande))
    }

    @Synchronized fun bloquer(pourquoi: String) {
        raison = pourquoi
        voulues = Vitesses.NULLES
    }

    @Synchronized fun debloquer() {
        raison = null
        mauvaisSensDepuis = null
        voulues = Vitesses.NULLES
    }

    @Synchronized fun abandonnee(t: Long) = t - recuA > ABANDON

    /** Vitesses à envoyer maintenant. Sans mesures fraîches ([m] nul), le drone reste sur place. */
    @Synchronized fun sortie(m: Mesures?, t: Long): Vitesses {
        if (m == null || raison != null || arretPris < arretDemande || t - recuA > FRAICHEUR) {
            mauvaisSensDepuis = null
            return Vitesses.NULLES
        }
        val v = cloturer(voulues, m)
        if (!mauvaisSens(v, m)) {
            mauvaisSensDepuis = null
            return v
        }
        val depuis = mauvaisSensDepuis ?: t.also { mauvaisSensDepuis = it }
        if (t - depuis < DELAI_SENS) return v
        bloquer("Le drone ne part pas dans le bon sens, prends la télécommande")
        return Vitesses.NULLES
    }

    private fun borner(v: Vitesses): Vitesses {
        val norme = sqrt(v.x * v.x + v.y * v.y + v.z * v.z)
        val k = if (norme > VITESSE_MAX) VITESSE_MAX / norme else 1.0
        return Vitesses(v.x * k, v.y * k, v.z * k, v.cap.coerceIn(-ANGLE_MAX, ANGLE_MAX), v.nacelle.coerceIn(-ANGLE_MAX, ANGLE_MAX))
    }

    private fun cloturer(v: Vitesses, m: Mesures): Vitesses {
        val z = if (m.z >= HAUTEUR_MAX && v.z > 0) 0.0 else v.z
        val eloigne = hypot(m.x, m.y) >= DISTANCE_MAX && v.x * m.x + v.y * m.y > 0
        return if (eloigne) v.copy(x = 0.0, y = 0.0, z = z) else v.copy(z = z)
    }

    /** Vrai si le drone avance franchement ailleurs que là où on l'envoie : axes inversés, boussole, vent violent. */
    private fun mauvaisSens(v: Vitesses, m: Mesures): Boolean {
        val demandee = hypot(v.x, v.y)
        val mesuree = hypot(m.vx, m.vy)
        val horizontal = demandee > VITESSE_SENS && mesuree > VITESSE_SENS &&
            (v.x * m.vx + v.y * m.vy) / (demandee * mesuree) < cos(Math.toRadians(60.0))
        val vertical = abs(v.z) > VITESSE_SENS && abs(m.vz) > VITESSE_SENS && v.z * m.vz < 0
        return horizontal || vertical
    }
}
