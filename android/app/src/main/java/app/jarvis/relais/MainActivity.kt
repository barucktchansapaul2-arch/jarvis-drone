package app.jarvis.relais

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

/**
 * Coquille Android du relais : la page de Jarvis au centre, et autour les commandes qui ne doivent
 * pas dépendre d'elle (STOP, donner ou reprendre la main).
 */
class MainActivity : Activity() {
    private companion object {
        const val ORIGINE = "https://appassets.androidplatform.net"
        const val PAGE = "$ORIGINE/assets/jarvis/relais.html"
        const val ENCRE = 0xFF0C0E14.toInt()
        const val BLEU = 0xFF0B3BD9.toInt()
        const val BLEU_PALE = 0xFFDDE3F5.toInt()
        const val ROUGE = 0xFFC8201A.toInt()
    }

    private val jarvis get() = application as Jarvis
    private val garde get() = jarvis.garde
    private val reseau = Reseau()
    private var drone: Drone? = null
    private var page: WebView? = null
    private var etat: TextView? = null
    private var boutonMain: Button? = null
    @Volatile private var flux: JavaScriptReplyProxy? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WebView.setWebContentsDebuggingEnabled(false)
        val ouvert = runCatching { reseau.ouvrir() }.isSuccess
        choisir(if (ouvert) null else "Un autre relais est déjà ouvert sur ce téléphone. Ferme-le, puis relance Jarvis.")
    }

    // ---------- Accueil ----------
    private fun choisir(souci: String? = null) {
        val boite = colonne(24)
        boite.gravity = Gravity.CENTER_VERTICAL
        boite.addView(texte("Relais Jarvis", 34f, true))
        boite.addView(texte("Ce téléphone transmet les ordres de l’iPhone au drone.", 17f), marge(8, 24))
        boite.addView(bouton("Drone virtuel (essai)", BLEU_PALE, BLEU) { ouvrir(reel = false) }, taille(64, 0, 12))
        boite.addView(bouton("Vrai drone", BLEU, Color.WHITE) { ouvrir(reel = true) }, taille(64, 0, 12))
        if (souci != null) boite.addView(texte(souci, 17f, true).apply { setTextColor(ROUGE) }, marge(0, 12))
        if (!BuildConfig.CLE_DJI) boite.addView(texte("Vrai drone : il manque la clé DJI dans cette version.", 15f))
        setContentView(boite)
    }

    private fun ouvrir(reel: Boolean) {
        if (reel) {
            if (!BuildConfig.CLE_DJI) return
            // La position approximative doit être demandée avec la précise, sinon Android peut ignorer la demande.
            val manquantes = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.READ_PHONE_STATE)
                .filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
            if (manquantes.isNotEmpty()) return requestPermissions(manquantes.toTypedArray(), 1)
            drone = jarvis.drone.also { d -> d.surEtat = { m -> runOnUiThread { montrer(m) } } }
        }
        piloter(reel)
        drone?.let { it.demarrer(); montrer(it.dernierEtat) }
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, resultats: IntArray) {
        if (resultats.isNotEmpty() && resultats.all { it == PackageManager.PERMISSION_GRANTED }) ouvrir(reel = true)
        else choisir("Le kit DJI a besoin de la position exacte et du téléphone. Autorise-les dans Paramètres, Applications, Relais Jarvis.")
    }

    // ---------- Écran du relais ----------
    @SuppressLint("ClickableViewAccessibility")
    private fun piloter(reel: Boolean) {
        val boite = colonne(0)
        val web = creerPage(reel)
        boite.addView(web, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        if (reel) {
            val barre = colonne(12)
            etat = texte("Je démarre…", 17f, true).also { barre.addView(it, marge(0, 8)) }
            boutonMain = bouton("Donner la main à Jarvis", BLEU, Color.WHITE) {
                val d = drone ?: return@bouton
                if (d.vol.main == Main.HUMAIN) d.vol.prendre(d.maintenant()) else d.vol.rendre("Tu reprends la main", d.maintenant())
            }.also { barre.addView(it, taille(56, 0, 8)) }
            // STOP indépendant de la page : agit dès que le doigt touche l'écran.
            val stop = bouton("STOP", ROUGE, Color.WHITE) { arreter() }
            stop.textSize = 34f
            stop.setOnTouchListener { _, e -> if (e.actionMasked == MotionEvent.ACTION_DOWN) arreter(); false }
            barre.addView(stop, taille(88, 0, 0))
            boite.addView(barre, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }
        setContentView(boite)
        page = web
        web.loadUrl(if (reel) "$PAGE?reel" else PAGE)
    }

    private fun montrer(message: String) {
        etat?.text = message
        boutonMain?.text = when (drone?.vol?.main) {
            Main.JARVIS, Main.DEMANDEE -> "Reprendre la main"
            Main.RENDUE -> "J’attends le drone…"
            else -> "Donner la main à Jarvis"
        }
    }

    private fun arreter() {
        val numero = garde.arreter()
        val d = drone
        val message = d?.vol?.messageStop()
        d?.vol?.interrompre(d.maintenant())
        page?.evaluateJavascript("globalThis.arretNatif?.($numero)", null)
        if (message != null) montrer(message)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun creerPage(reel: Boolean): WebView {
        val fichiers = WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        val web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.settings.allowFileAccess = false
        web.settings.allowContentAccess = false
        web.settings.mediaPlaybackRequiresUserGesture = false
        web.setBackgroundColor(Color.WHITE)
        web.webViewClient = object : WebViewClient() {
            // Rien d'autre que les fichiers de l'application : le pont natif n'est jamais exposé à un site.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = !interne(request.url)
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) =
                if (interne(request.url)) fichiers.shouldInterceptRequest(request.url) else refus()

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                garde.bloquer("Le relais s’est arrêté, prends la télécommande")
                rendre("Le relais s’est arrêté")
                recreate()
                return true
            }
        }
        web.addJavascriptInterface(Pont(), "DroneNatif")
        if (reel && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)
        ) {
            WebViewCompat.addWebMessageListener(web, "FluxNatif", setOf(ORIGINE)) { _, _, _, _, reponse -> flux = reponse }
            drone?.surImage = { donnees, cle, h265 ->
                val message = ByteArray(donnees.size + 2)
                message[0] = if (cle) 1 else 0
                message[1] = if (h265) 1 else 0
                donnees.copyInto(message, 2)
                runOnUiThread { runCatching { flux?.postMessage(message) } }
            }
        }
        return web
    }

    private fun interne(url: Uri) = url.scheme == "https" && url.host == "appassets.androidplatform.net"
    private fun refus() = android.webkit.WebResourceResponse("text/plain", "utf-8", 403, "Interdit", emptyMap(), "".byteInputStream())

    /** Ce que la page peut demander. Aucune vitesse n'atteint le drone sans passer par [Garde]. */
    private inner class Pont {
        @JavascriptInterface fun adresse(): String = JSONObject().put("ip", Reseau.adresse() ?: JSONObject.NULL).put("port", Reseau.PORT).toString()
        @JavascriptInterface fun jeton(j: String) = reseau.attendre(j)
        @JavascriptInterface fun reponse(j: String): String? = reseau.lire(j)
        @JavascriptInterface fun lire(): String = drone?.lire() ?: "{}"
        @JavascriptInterface fun envoyer(x: Double, y: Double, z: Double, cap: Double, nacelle: Double) =
            garde.commander(Vitesses(x, y, z, cap, nacelle), SystemClock.elapsedRealtime())
        @JavascriptInterface fun decoller() { drone?.let { it.vol.decoller(it.maintenant()) } }
        @JavascriptInterface fun atterrir() { drone?.vol?.atterrir() }
        @JavascriptInterface fun interrompre() { drone?.let { it.vol.interrompre(it.maintenant()) } }
        @JavascriptInterface fun imageCle() { drone?.demanderImageCle() }
        @JavascriptInterface fun arretPris(numero: Int) = garde.confirmer(numero)
    }

    // ---------- Vie de l'écran ----------
    // Pas de service en arrière-plan, exprès : sans cet écran sous les yeux, Jarvis ne pilote pas.
    private fun rendre(raison: String) { drone?.let { it.vol.rendre(raison, it.maintenant()) } }

    override fun onPause() {
        super.onPause()
        // Une fenêtre couvre peut-être STOP. Un atterrissage en cours, lui, continue.
        if (drone?.vol?.main == Main.JARVIS) {
            val numero = garde.arreter()
            drone?.let { it.vol.interrompreDecollage(it.maintenant()) }
            page?.evaluateJavascript("globalThis.arretNatif?.($numero, true)", null)
        }
    }

    override fun onStop() {
        super.onStop()
        rendre("Jarvis n’est plus à l’écran")
    }

    override fun onDestroy() {
        rendre("Jarvis est fermé")
        drone?.surEtat = null
        drone?.surImage = null
        reseau.fermer()
        page?.destroy()
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (drone?.vol?.main == Main.JARVIS) montrer("Reprends d’abord la main avant de quitter") else @Suppress("DEPRECATION") super.onBackPressed()
    }

    // ---------- Petites vues ----------
    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun colonne(bord: Int) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setBackgroundColor(Color.WHITE)
        setPadding(dp(bord), dp(bord), dp(bord), dp(bord))
        fitsSystemWindows = true
    }
    private fun texte(t: String, taille: Float, gras: Boolean = false) = TextView(this).apply {
        text = t
        textSize = taille
        setTextColor(ENCRE)
        if (gras) typeface = Typeface.DEFAULT_BOLD
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private fun bouton(t: String, fond: Int, encre: Int, agir: () -> Unit) = Button(this).apply {
        text = t
        textSize = 19f
        isAllCaps = false
        typeface = Typeface.DEFAULT_BOLD
        setTextColor(encre)
        stateListAnimator = null
        background = GradientDrawable().apply { setColor(fond); cornerRadius = dp(14).toFloat() }
        setOnClickListener { agir() }
    }
    private fun marge(haut: Int, bas: Int) = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(haut); bottomMargin = dp(bas) }
    private fun taille(hauteur: Int, haut: Int, bas: Int) = LinearLayout.LayoutParams(MATCH_PARENT, dp(hauteur)).apply { topMargin = dp(haut); bottomMargin = dp(bas) }
}
