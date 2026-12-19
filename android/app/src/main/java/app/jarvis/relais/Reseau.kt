package app.jarvis.relais

import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.util.Base64
import java.util.concurrent.Semaphore
import kotlin.concurrent.thread

/** N'offre au Wi-Fi que /reponse, avec le jeton du code affiché, pour une seule réponse. */
class Reseau(private val port: Int = PORT) {
    companion object {
        const val PORT = 8131
        private const val TAILLE_MAX = 16384
        private val JETON = Regex("[A-Za-z0-9_-]{20,64}")
        private val REPONSE = Regex("[A-Za-z0-9_-]{20,8000}")
        private val PIXEL = Base64.getDecoder().decode("R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==")

        /** Adresse de ce téléphone sur le Wi-Fi (ou sur son propre partage de connexion). */
        fun adresse(): String? = runCatching {
            NetworkInterface.getNetworkInterfaces().toList()
                .filter { it.isUp && !it.isLoopback }
                .sortedByDescending { i -> listOf("wlan", "swlan", "ap").any { i.name.startsWith(it) } }
                .flatMap { it.inetAddresses.toList() }
                .firstOrNull { it is Inet4Address && it.isSiteLocalAddress }?.hostAddress
        }.getOrNull()
    }

    private var serveur: ServerSocket? = null
    private val places = Semaphore(8)
    private var jeton: String? = null
    private var reponse: String? = null

    @Synchronized fun attendre(nouveau: String): Boolean {
        if (!JETON.matches(nouveau)) return false
        jeton = nouveau
        reponse = null
        return true
    }

    /** null : code périmé ; vide : pas encore de réponse. */
    @Synchronized fun lire(pour: String): String? = if (pour == jeton) reponse ?: "" else null

    @Synchronized fun recevoir(j: String?, r: String?): Int = when {
        j == null || r == null || j != jeton || !REPONSE.matches(r) -> 404
        reponse != null && reponse != r -> 409
        else -> { reponse = r; 200 }
    }

    fun ouvrir() {
        val s = ServerSocket().apply { reuseAddress = true; bind(InetSocketAddress(port), 8) }
        serveur = s
        thread(isDaemon = true, name = "reponse") {
            // Un client lent ne doit pas bloquer l'iPhone : chacun son fil, en nombre limité.
            while (!s.isClosed) runCatching {
                val c = s.accept()
                if (places.tryAcquire()) thread(isDaemon = true) { try { c.use(::traiter) } catch (_: Exception) {} finally { places.release() } } else c.close()
            }
        }
    }

    private fun traiter(c: Socket) {
        c.soTimeout = 1000
        val limite = System.nanoTime() + 3_000_000_000L
        val entree = c.getInputStream()
        val lu = StringBuilder()
        while (lu.length < TAILLE_MAX && !lu.endsWith("\r\n\r\n") && System.nanoTime() < limite) {
            val octet = entree.read()
            if (octet < 0) break
            lu.append(octet.toChar())
        }
        val ligne = lu.lineSequence().first().split(' ')
        val chemin = ligne.getOrNull(1) ?: ""
        val champs = chemin.substringAfter('?', "").split('&').filter { '=' in it }
            .associate { it.substringBefore('=') to runCatching { URLDecoder.decode(it.substringAfter('='), "UTF-8") }.getOrDefault("") }
        val code = if (ligne[0] == "GET" && chemin.substringBefore('?') == "/reponse") recevoir(champs["j"], champs["r"]) else 404
        val image = code == 200 && !lu.contains("text/html")
        val texte = if (code == 200) "C’est bon. Ferme cet onglet et reviens sur Jarvis." else "Code périmé. Scanne le nouveau code du relais."
        val corps = if (image) PIXEL else page(texte).toByteArray()
        c.getOutputStream().apply {
            write(("HTTP/1.1 $code Jarvis\r\nContent-Type: ${if (image) "image/gif" else "text/html; charset=utf-8"}\r\n" +
                "Content-Length: ${corps.size}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n").toByteArray())
            write(corps)
            flush()
        }
    }

    private fun page(texte: String) = "<!doctype html><html lang=\"fr\"><meta name=\"viewport\" content=\"width=device-width\">" +
        "<title>Jarvis</title><body style=\"font:600 24px system-ui;padding:32px\"><p>$texte</p>"

    fun fermer() { runCatching { serveur?.close() } }
}
