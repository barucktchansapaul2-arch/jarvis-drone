package app.jarvis.relais

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.sqrt

class GardeTest {
    private val ici = Mesures(0.0, 10.0, 10.0, 0.0, 0.0, 0.0)
    private val nord = Vitesses(0.0, 3.0, 0.0, 0.0, 0.0)
    private val sud = Vitesses(0.0, -3.0, 0.0, 0.0, 0.0)

    private fun Garde.voler(v: Vitesses, m: Mesures, de: Long, a: Long) {
        for (t in de..a step 50) { commander(v, t); sortie(m, t) }
    }

    @Test fun g01_sansCommandeLeDroneResteSurPlace() = assertTrue(Garde().sortie(ici, 0).nulle)

    @Test fun g02_commandeFraichePuisZeroPuisAbandon() {
        val g = Garde()
        g.commander(nord, 1000)
        assertEquals(nord, g.sortie(ici, 1100))
        assertEquals(nord, g.sortie(ici, 1400))
        assertTrue(g.sortie(ici, 1401).nulle)
        assertFalse(g.abandonnee(5900))
        assertTrue(g.abandonnee(6001))
    }

    @Test fun g03_valeursNonFiniesRemplaceesParZero() {
        for (v in listOf(Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY)) {
            val g = Garde()
            g.commander(nord.copy(cap = v), 0)
            assertTrue(g.sortie(ici, 0).nulle)
        }
    }

    @Test fun g04_vitessesBorneesSansChangerDeDirection() {
        val g = Garde()
        g.commander(Vitesses(30.0, 40.0, 0.0, 999.0, -999.0), 0)
        val v = g.sortie(ici, 0)
        assertEquals(Garde.VITESSE_MAX, sqrt(v.x * v.x + v.y * v.y), 1e-9)
        assertEquals(0.75, v.x / v.y, 1e-9)
        assertEquals(Garde.ANGLE_MAX, v.cap, 0.0)
        assertEquals(-Garde.ANGLE_MAX, v.nacelle, 0.0)
    }

    @Test fun g05_limitesMaisRetourPossible() {
        val g = Garde()
        val bord = Mesures(0.0, 104.0, 63.0, 0.0, 0.0, 0.0)
        g.commander(Vitesses(0.0, 3.0, 2.0, 10.0, 0.0), 0)
        assertEquals(Vitesses(0.0, 0.0, 0.0, 10.0, 0.0), g.sortie(bord, 0))
        val retour = Vitesses(0.0, -3.0, -1.0, 0.0, 0.0)
        g.commander(retour, 10)
        assertEquals(retour, g.sortie(bord, 10))
    }

    @Test fun g06_stopNatifTientJusquaLaConfirmation() {
        val g = Garde()
        g.commander(nord, 0)
        val premier = g.arreter()
        val second = g.arreter()
        g.commander(nord, 50)
        assertTrue(g.sortie(ici, 50).nulle)
        g.confirmer(premier)
        assertTrue(g.sortie(ici, 60).nulle)
        g.confirmer(second + 10) // numéro inventé : ne vaut pas pour les arrêts à venir
        g.commander(nord, 70)
        assertEquals(nord, g.sortie(ici, 70))
        g.arreter()
        g.commander(nord, 80)
        assertTrue(g.sortie(ici, 80).nulle)
    }

    @Test fun g07_sansMesuresLeDroneResteSurPlace() {
        val g = Garde()
        g.commander(nord, 0)
        assertTrue(g.sortie(null, 0).nulle)
    }

    @Test fun g08_axesInversesArretJusquauGesteDeLutilisateur() {
        val g = Garde()
        g.voler(nord, ici.copy(vx = 2.0), 0, 1300)
        assertNotNull(g.blocage)
        g.commander(nord, 1350)
        assertTrue(g.sortie(ici, 1350).nulle)
        g.debloquer()
        assertNull(g.blocage)
        assertTrue("rien ne repart avant un nouvel ordre", g.sortie(ici, 1350).nulle)
        g.commander(nord, 1400)
        assertEquals(nord, g.sortie(ici, 1400))
    }

    @Test fun g09_demiTourNormalLelanNeBloquePas() {
        val g = Garde()
        g.voler(sud, ici.copy(vy = 2.0), 0, 900)
        g.voler(sud, ici.copy(vy = -2.0), 950, 3000)
        assertNull(g.blocage)
    }

    @Test fun g10_monteeDemandeeDescenteMesuree() {
        val g = Garde()
        g.voler(Vitesses(0.0, 0.0, 2.0, 0.0, 0.0), ici.copy(vz = -2.0), 0, 1300)
        assertNotNull(g.blocage)
    }
}
