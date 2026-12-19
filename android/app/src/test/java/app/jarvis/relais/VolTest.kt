package app.jarvis.relais

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VolTest {
    /** Kit DJI imité : les réponses arrivent quand le test le décide. */
    private class FauxKit : Commandes {
        val appels = mutableListOf<String>()
        val fins = mutableMapOf<String, (String?) -> Unit>()
        var reponses = mutableMapOf<String, String?>() // réponse immédiate ; absente : en attente
        var derniere: Vitesses? = null
        var envois = 0
        private fun agir(nom: String, fin: (String?) -> Unit) {
            appels += nom
            if (nom in reponses) fin(reponses[nom]) else fins[nom] = fin
        }
        override fun activer(fin: (String?) -> Unit) = agir("activer", fin)
        override fun desactiver(fin: (String?) -> Unit) = agir("desactiver", fin)
        override fun decoller(fin: (String?) -> Unit) = agir("decoller", fin)
        override fun arreterDecollage(fin: (String?) -> Unit) = agir("arreterDecollage", fin)
        override fun atterrir(fin: (String?) -> Unit) = agir("atterrir", fin)
        override fun arreterAtterrissage(fin: (String?) -> Unit) = agir("arreterAtterrissage", fin)
        override fun confirmerAtterrissage(fin: (String?) -> Unit) = agir("confirmer", fin)
        override fun vitesses(v: Vitesses) { derniere = v; envois++ }
        override fun nacelle(degresParSeconde: Double) { appels += "nacelle $degresParSeconde" }
        fun fois(nom: String) = appels.count { it == nom }
    }

    private class Banc {
        val kit = FauxKit().apply { reponses = mutableMapOf("activer" to null, "desactiver" to null, "decoller" to null, "arreterDecollage" to null, "atterrir" to null, "arreterAtterrissage" to null, "confirmer" to null) }
        val garde = Garde()
        val messages = mutableListOf<String>()
        val vol = Vol(kit, garde) { messages += it }
        var t = 10_000L
        var lat = -7.0
        var lon = 29.7
        var haut = 0.0
        var v = Vitesses.NULLES // ce que demande la page
        var vivante = true
        var capteurs = true

        init {
            vol.noterPret(); vol.noterLiaison(true, t); vol.noterMoteurs(false); vol.noterGps(5); vol.noterBatterie(90)
            vol.noterMaison(lat, lon, t); vol.noterMaisonFixee(true); vol.noterLieu(lat, lon, haut, t)
            vol.noterVitesse(0.0, 0.0, 0.0, t); vol.noterCap(0.0, t)
            avancer(100)
        }
        fun avancer(ms: Long, chaque: () -> Unit = {}) {
            val fin = t + ms
            while (t < fin) {
                t += 50
                if (vivante) garde.commander(v, t)
                if (capteurs) vol.noterCap((t % 360).toDouble(), t)
                chaque()
                vol.battement(t)
            }
        }
        fun prendre() { vol.prendre(t); assertEquals(Main.JARVIS, vol.main) }
        /** En l'air à 10 m, Jarvis aux commandes. */
        fun enVol(): Banc {
            prendre()
            vol.decoller(t)
            vol.noterMoteurs(true); vol.noterMode(ModeVol.DECOLLAGE, t); avancer(500)
            vol.noterEnVol(true); haut = 10.0; vol.noterLieu(lat, lon, haut, t); vol.noterMode(ModeVol.NORMAL, t)
            avancer(500)
            messages.clear(); kit.appels.clear()
            return this
        }
        fun nord(metres: Double) { lat += metres / 111194.9; vol.noterLieu(lat, lon, haut, t) }
        val illisible get() = "x" !in vol.lecture(t)
    }

    private val nord = Vitesses(0.0, 3.0, 0.0, 0.0, 0.0)

    // ---------- Qui a la main ----------
    @Test fun v01_volNormalVitessesTransmises() {
        val b = Banc().enVol()
        b.v = nord
        b.vol.noterVitesse(0.0, 3.0, 0.0, b.t)
        b.avancer(2000) { b.nord(0.15) }
        assertEquals(nord, b.kit.derniere)
        assertEquals(6.0, b.vol.lecture(b.t)["y"] as Double, 0.1)
    }

    @Test fun v02_manettesReprisesOnInsisteJusquaConfirmation() {
        val b = Banc().enVol()
        b.kit.reponses["desactiver"] = "occupé"
        b.vol.rendre("Tu as repris les manettes", b.t)
        assertEquals(Main.RENDUE, b.vol.main)
        assertFalse(b.messages.any { "Tu as la main" in it })
        val avant = b.kit.envois
        b.avancer(2000)
        assertEquals("plus aucune vitesse", avant, b.kit.envois)
        assertTrue(b.kit.fois("desactiver") >= 4)
        assertTrue(Vol.PAUSE in b.messages)
        b.vol.prendre(b.t)
        assertEquals("pas de nouvelle prise tant que le drone n'a pas confirmé", Main.RENDUE, b.vol.main)
        b.kit.reponses["desactiver"] = null
        b.avancer(600)
        assertEquals(Main.HUMAIN, b.vol.main)
        assertTrue("Tu as la main" in b.messages.last())
    }

    @Test fun v03_changementDeModeOuPerteDuPilotageDesactiveVraiment() {
        for (cas in 0..3) {
            val b = Banc().enVol()
            b.avancer(600)
            when (cas) {
                0 -> b.vol.noterMode(ModeVol.AUTRE, b.t)
                1 -> b.vol.noterPilotage(false, b.t)
                2 -> b.vol.noterLiaison(false, b.t)
                3 -> b.vol.noterMode(ModeVol.ATTERRISSAGE, b.t)
            }
            assertEquals("cas $cas", 1, b.kit.fois("desactiver"))
            assertEquals(Main.HUMAIN, b.vol.main)
        }
    }

    @Test fun v04_accordDuDroneArriveApresLeDepartDeLutilisateur() {
        val b = Banc()
        b.kit.reponses.remove("activer")
        b.vol.prendre(b.t)
        assertEquals(Main.DEMANDEE, b.vol.main)
        b.vol.rendre("Jarvis n’est plus à l’écran", b.t)
        assertEquals(Main.HUMAIN, b.vol.main)
        b.kit.fins["activer"]!!(null)
        assertEquals("le drone est repris à Jarvis", 2, b.kit.fois("desactiver"))
        assertEquals(Main.HUMAIN, b.vol.main)
    }

    @Test fun v05_pageMorteVitessesNullesPuisMainRendue() {
        val b = Banc().enVol()
        b.v = nord
        b.avancer(200)
        b.vivante = false
        b.avancer(600)
        assertTrue(b.kit.derniere!!.nulle)
        b.avancer(5000)
        assertEquals(Main.HUMAIN, b.vol.main)
    }

    // ---------- Décollage ----------
    @Test fun v10_decollageRefuseAvecLaRaison() {
        val cas = listOf<(Banc) -> Unit>(
            { it.vol.noterGps(3) }, { it.vol.noterMaisonFixee(false) }, { it.vol.noterBatterie(20) },
            { it.vol.noterBoussole(true) }, { it.vol.noterMoteurs(null) }, { it.vol.noterLieu(0.0, 0.0, 0.0, it.t) },
        )
        cas.forEachIndexed { i, gener ->
            val b = Banc()
            b.prendre()
            gener(b)
            b.vol.decoller(b.t)
            assertEquals("cas $i", 0, b.kit.fois("decoller"))
            assertNotNull("cas $i", b.vol.lecture(b.t)["echec"])
        }
        val sansMain = Banc()
        sansMain.vol.decoller(sansMain.t)
        assertEquals(0, sansMain.kit.fois("decoller"))
    }

    @Test fun v11_stopJusteApresDecolleAnnuleMemeSiLesMoteursPartentEnRetard() {
        val b = Banc()
        b.prendre()
        b.vol.decoller(b.t)
        b.avancer(300)
        b.vol.interrompre(b.t)
        assertEquals("tout de suite", 1, b.kit.fois("arreterDecollage"))
        b.avancer(200)
        b.vol.noterMoteurs(true); b.vol.noterMode(ModeVol.DECOLLAGE, b.t)
        val avant = b.kit.fois("arreterDecollage")
        b.avancer(1000)
        assertTrue("et encore une fois le décollage parti", b.kit.fois("arreterDecollage") >= avant + 3)
        b.vol.decoller(b.t)
        assertEquals(1, b.kit.fois("decoller"))
    }

    @Test fun v12_stopNatifNonConfirmeNiDecollageNiAtterrissageParLaPage() {
        val b = Banc()
        b.prendre()
        b.garde.arreter()
        b.vol.decoller(b.t)
        assertEquals(0, b.kit.fois("decoller"))
        val c = Banc().enVol()
        c.garde.arreter()
        c.vol.atterrir()
        assertEquals(0, c.kit.fois("atterrir"))
    }

    @Test fun v13_aucuneVitessePendantLeDecollageAutomatique() {
        val b = Banc()
        b.prendre()
        b.vol.decoller(b.t)
        b.vol.noterMoteurs(true); b.vol.noterEnVol(true) // en vol avant même le mode « décollage »
        b.v = Vitesses(0.0, 0.0, 1.0, 0.0, 0.0)
        b.avancer(300)
        b.vol.noterMode(ModeVol.DECOLLAGE, b.t)
        b.avancer(2000)
        assertEquals(0, b.kit.envois)
        b.haut = 1.2; b.vol.noterLieu(b.lat, b.lon, b.haut, b.t); b.vol.noterMode(ModeVol.NORMAL, b.t)
        b.avancer(200)
        assertTrue(b.kit.envois > 0)
    }

    // ---------- Origine et mesures ----------
    @Test fun v20_originePriseAuDemarrageDesMoteursMemeSiLePointDjiEstLoin() {
        val b = Banc()
        b.vol.noterMaison(b.lat + 30 / 111194.9, b.lon, b.t)
        b.enVol()
        assertEquals(0.0, b.vol.lecture(b.t)["y"] as Double, 0.01)
        b.vol.noterMaison(b.lat + 80 / 111194.9, b.lon, b.t) // le point DJI change en vol
        assertEquals(0.0, b.vol.lecture(b.t)["y"] as Double, 0.01)
    }

    @Test fun v21_positionFigeeAlorsQueLeDroneBouge() {
        val b = Banc().enVol()
        b.v = nord
        b.vol.noterVitesse(0.0, 3.0, 0.0, b.t)
        b.avancer(2000)
        assertTrue(b.illisible)
        assertTrue(b.kit.derniere!!.nulle)
    }

    @Test fun v22_positionEtVitesseFigeesEnsemble() {
        val b = Banc().enVol()
        b.v = nord
        b.avancer(3500)
        assertTrue(b.illisible)
        b.avancer(10_000) { assertTrue("ne repart pas par à-coups", b.kit.derniere!!.nulle) }
        b.nord(0.2)
        b.avancer(100)
        assertFalse(b.illisible)
    }

    @Test fun v23_altitudeFigeeGpsPerduLiaisonMuetteOuSaut() {
        val altitude = Banc().enVol()
        altitude.vol.noterVitesse(0.0, 0.0, 2.0, altitude.t)
        altitude.avancer(2000)
        assertTrue(altitude.illisible)

        val gps = Banc().enVol()
        gps.vol.noterGps(2)
        assertTrue(gps.illisible)

        val muette = Banc().enVol()
        muette.capteurs = false
        muette.avancer(1600)
        assertTrue(muette.illisible)

        val saut = Banc().enVol()
        saut.avancer(200)
        saut.nord(60.0)
        assertTrue(saut.illisible)
        saut.avancer(1600)
        assertFalse(saut.illisible)
    }

    @Test fun v24_stationnaireSansBougerResteLisible() {
        val b = Banc().enVol()
        b.avancer(20_000)
        assertFalse(b.illisible)
    }

    @Test fun v25_altitudeNegativeTransmiseTelleQuelle() {
        val b = Banc().enVol()
        b.vol.noterLieu(b.lat, b.lon, -2.3, b.t)
        assertEquals(-2.3, b.vol.lecture(b.t)["z"] as Double, 0.0)
    }

    // ---------- Atterrissage ----------
    @Test fun v30_atterrirMarcheSansMesuresEtSeConfirme() {
        val b = Banc().enVol()
        b.vol.noterGps(0)
        b.vol.atterrir()
        assertEquals(1, b.kit.fois("atterrir"))
        b.vol.noterMode(ModeVol.ATTERRISSAGE, b.t)
        assertEquals("notre atterrissage ne fait pas perdre la main", Main.JARVIS, b.vol.main)
        b.kit.reponses["confirmer"] = "pas encore"
        b.vol.noterConfirmation(true)
        b.avancer(1600)
        assertTrue("confirmation répétée", b.kit.fois("confirmer") >= 3)
        b.vol.noterMoteurs(false)
        assertEquals(false, b.vol.lecture(b.t)["atterrissage"])
    }

    @Test fun v31_stopPendantLatterrissageInsisteEtPrevient() {
        val b = Banc().enVol()
        b.vol.atterrir()
        b.vol.noterMode(ModeVol.ATTERRISSAGE, b.t)
        b.kit.reponses["arreterAtterrissage"] = "refusé"
        b.vol.interrompre(b.t)
        assertTrue(Vol.PAUSE in b.vol.messageStop())
        b.avancer(2000)
        assertTrue(b.kit.fois("arreterAtterrissage") >= 4)
        assertTrue(b.messages.any { "descend encore" in it })
        assertEquals(true, b.vol.lecture(b.t)["atterrissage"])
        b.kit.reponses["arreterAtterrissage"] = null
        b.avancer(600)
        assertEquals(false, b.vol.lecture(b.t)["atterrissage"])
    }

    @Test fun v32_batterieVideAtterrissageMemeApresUnStop() {
        val b = Banc().enVol()
        b.avancer(600)
        b.garde.arreter()
        b.vol.noterBatterie(0)
        b.avancer(500)
        b.vol.noterBatterie(60)
        b.avancer(2000)
        assertEquals("une mesure isolée ne pose pas le drone", 0, b.kit.fois("atterrir"))
        b.vol.noterBatterie(5)
        b.avancer(1600)
        assertEquals(1, b.kit.fois("atterrir"))
        b.vol.interrompre(b.t)
        assertEquals(0, b.kit.fois("arreterAtterrissage"))
    }

    @Test fun v33_stopSansLaMainNePrometRien() {
        val b = Banc().enVol()
        b.vol.rendre("Tu as repris les manettes", b.t)
        assertTrue(Vol.PAUSE in b.vol.messageStop())
    }

    // ---------- Seconde relecture ----------
    @Test fun v50_apresUnStopEtUneErreurLeDecollageRedevientPossible() {
        val b = Banc()
        b.prendre()
        b.kit.reponses.remove("decoller")
        b.vol.decoller(b.t)
        b.avancer(200)
        b.vol.interrompre(b.t)
        b.kit.fins["decoller"]!!("délai dépassé")
        b.vol.decoller(b.t)
        assertEquals("pas pendant l'annulation", 1, b.kit.fois("decoller"))
        b.avancer(8000)
        b.vol.decoller(b.t)
        assertEquals(2, b.kit.fois("decoller"))
    }

    @Test fun v51_decollageQuiPartMalgreUneErreurEstAnnule() {
        val b = Banc()
        b.prendre()
        b.kit.reponses["decoller"] = "délai dépassé"
        b.vol.decoller(b.t)
        assertEquals("annulé d'office", 1, b.kit.fois("arreterDecollage"))
        b.avancer(9000)
        b.vol.noterMoteurs(true); b.vol.noterMode(ModeVol.DECOLLAGE, b.t)
        assertTrue(Vol.PAUSE in b.vol.messageStop())
        val avant = b.kit.fois("arreterDecollage")
        b.vol.interrompre(b.t)
        b.avancer(1000)
        assertTrue("même très en retard, STOP agit", b.kit.fois("arreterDecollage") >= avant + 3)
    }

    @Test fun v52_mainRenduePendantUnAtterrissageIlContinueEtSoublie() {
        val b = Banc().enVol()
        b.vol.atterrir()
        b.vol.noterMode(ModeVol.ATTERRISSAGE, b.t)
        b.vol.rendre("Jarvis n’est plus à l’écran", b.t)
        b.vol.interrompre(b.t)
        b.avancer(10_000)
        assertEquals(0, b.kit.fois("arreterAtterrissage"))
        assertEquals(false, b.vol.lecture(b.t)["atterrissage"])
    }

    @Test fun v53_annulationRefuseeMaisLeDroneNeDescendPlus() {
        val b = Banc().enVol()
        b.vol.atterrir()
        b.vol.noterMode(ModeVol.ATTERRISSAGE, b.t)
        b.avancer(500)
        b.kit.reponses["arreterAtterrissage"] = "refusé"
        b.vol.interrompre(b.t)
        b.avancer(200)
        b.vol.noterMode(ModeVol.NORMAL, b.t)
        b.avancer(1500)
        assertEquals(false, b.vol.lecture(b.t)["atterrissage"])
        val avant = b.kit.envois
        b.avancer(200)
        assertTrue("Jarvis pilote de nouveau", b.kit.envois > avant)
        b.vol.atterrir()
        assertEquals(2, b.kit.fois("atterrir"))
    }

    @Test fun v54_reprendreLeMouvementApresUnLongStationnaire() {
        val b = Banc().enVol()
        b.avancer(8000)
        b.vol.noterVitesse(0.0, 0.0, 0.6, b.t) // la vitesse arrive avant la nouvelle altitude
        assertFalse(b.illisible)
        b.avancer(1000)
        assertFalse(b.illisible)
        b.avancer(1000)
        assertTrue("mais une altitude vraiment figée se voit", b.illisible)
    }

    @Test fun v55_donnerLaMainSoldeUnStopJamaisConfirme() {
        val b = Banc().enVol()
        b.garde.arreter()
        b.vol.rendre("page morte", b.t)
        b.prendre()
        b.v = Vitesses(0.0, 0.0, 0.0, 10.0, 0.0)
        b.avancer(200)
        assertEquals(10.0, b.kit.derniere!!.cap, 0.0)
    }

    @Test fun v56_coupureEnVolLorigineNeChangePas() {
        val b = Banc()
        b.vol.noterMaison(b.lat + 40 / 111194.9, b.lon, b.t)
        b.enVol()
        b.vol.noterMoteurs(null)
        assertTrue(b.illisible)
        b.vol.noterMoteurs(true)
        assertEquals(0.0, b.vol.lecture(b.t)["y"] as Double, 0.01)
    }

    @Test fun v57_perteDuPilotageAnnonceeTropTotEstRevue() {
        val b = Banc()
        b.prendre()
        b.vol.noterPilotage(false, b.t)
        assertEquals(Main.JARVIS, b.vol.main)
        b.avancer(700)
        assertEquals(Main.HUMAIN, b.vol.main)
        b.prendre()
        b.vol.noterPilotage(false, b.t); b.vol.noterPilotage(true, b.t)
        b.avancer(700)
        assertEquals(Main.JARVIS, b.vol.main)
    }

    @Test fun v58_mauvaisSelecteurLaMainEstRefusee() {
        val b = Banc().enVol()
        b.vol.noterMode(ModeVol.AUTRE, b.t)
        b.vol.prendre(b.t)
        assertEquals(Main.HUMAIN, b.vol.main)
        assertTrue("sélecteur" in b.messages.last())
    }

    // ---------- Caméra ----------
    @Test fun v40_arretDeLaCameraRepeteEtEnvoyeEnRendantLaMain() {
        val b = Banc().enVol()
        b.v = Vitesses(0.0, 0.0, 0.0, 0.0, -10.0)
        b.avancer(200)
        b.v = Vitesses.NULLES
        b.avancer(500)
        assertEquals(4, b.kit.fois("nacelle 0.0"))
        b.v = Vitesses(0.0, 0.0, 0.0, 0.0, -10.0)
        b.avancer(200)
        b.vol.rendre("fin", b.t)
        assertEquals(5, b.kit.fois("nacelle 0.0"))
    }

    @Test fun v41_mauvaisSensRendLaMain() {
        val b = Banc().enVol()
        b.v = nord
        b.vol.noterVitesse(3.0, 0.0, 0.0, b.t)
        b.avancer(1500) { b.lon += 0.15 / 110000; b.vol.noterLieu(b.lat, b.lon, b.haut, b.t) }
        assertEquals(Main.HUMAIN, b.vol.main)
        assertTrue(b.messages.any { "bon sens" in it })
        b.prendre()
        assertNull(b.garde.blocage)
    }
}
