package app.jarvis.relais

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.HttpURLConnection
import java.net.URL

class ReseauTest {
    private val jeton = "j".repeat(32)
    private val reponse = "r".repeat(40)

    @Test fun n01_uneSeuleReponseAvecLeBonJeton() {
        val r = Reseau()
        assertEquals(404, r.recevoir(jeton, reponse))
        assertFalse(r.attendre("trop court"))
        assertTrue(r.attendre(jeton))
        assertEquals("", r.lire(jeton))
        assertEquals(404, r.recevoir("x".repeat(32), reponse))
        assertEquals(404, r.recevoir(jeton, "<script>alert(1)</script>"))
        assertEquals(200, r.recevoir(jeton, reponse))
        assertEquals(200, r.recevoir(jeton, reponse))
        assertEquals(409, r.recevoir(jeton, "z".repeat(40)))
        assertEquals(reponse, r.lire(jeton))
        r.attendre("k".repeat(32))
        assertNull(r.lire(jeton))
        assertEquals(404, r.recevoir(jeton, reponse))
    }

    @Test fun n02_rienDautreNestOffertAuReseau() {
        val r = Reseau(18131)
        r.ouvrir()
        try {
            r.attendre(jeton)
            fun code(chemin: String, methode: String = "GET") =
                (URL("http://127.0.0.1:18131$chemin").openConnection() as HttpURLConnection).apply { requestMethod = methode }.responseCode
            for (c in listOf("/", "/local/adresse", "/reponse", "/reponse?j=%zz&r=1", "/../x")) assertEquals(c, 404, code(c))
            assertEquals(404, code("/reponse?j=$jeton&r=$reponse", "DELETE"))
            assertEquals("", r.lire(jeton))
            assertEquals(200, code("/reponse?j=$jeton&r=$reponse"))
            assertEquals(reponse, r.lire(jeton))
        } finally {
            r.fermer()
        }
    }
}
