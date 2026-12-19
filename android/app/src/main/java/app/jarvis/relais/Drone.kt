package app.jarvis.relais

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import dji.open.pilot.client.manager.ServerState
import dji.sdk.keyvalue.key.BatteryKey
import dji.sdk.keyvalue.key.DJIActionKeyInfo
import dji.sdk.keyvalue.key.DJIKeyInfo
import dji.sdk.keyvalue.key.FlightControllerKey
import dji.sdk.keyvalue.key.GimbalKey
import dji.sdk.keyvalue.key.KeyTools
import dji.sdk.keyvalue.key.RemoteControllerKey
import dji.sdk.keyvalue.value.common.ComponentIndexType
import dji.sdk.keyvalue.value.common.EmptyMsg
import dji.sdk.keyvalue.value.flightcontroller.FlightControlAuthorityChangeReason
import dji.sdk.keyvalue.value.flightcontroller.FlightCoordinateSystem
import dji.sdk.keyvalue.value.flightcontroller.FlightMode
import dji.sdk.keyvalue.value.flightcontroller.GPSSignalLevel
import dji.sdk.keyvalue.value.flightcontroller.RollPitchControlMode
import dji.sdk.keyvalue.value.flightcontroller.VerticalControlMode
import dji.sdk.keyvalue.value.flightcontroller.VirtualStickFlightControlParam
import dji.sdk.keyvalue.value.flightcontroller.YawControlMode
import dji.sdk.keyvalue.value.gimbal.CtrlInfo
import dji.sdk.keyvalue.value.gimbal.GimbalSpeedRotation
import dji.v5.common.callback.CommonCallbacks
import dji.v5.common.error.IDJIError
import dji.v5.common.register.DJISDKInitEvent
import dji.v5.manager.KeyManager
import dji.v5.manager.SDKManager
import dji.v5.manager.aircraft.virtualstick.VirtualStickManager
import dji.v5.manager.aircraft.virtualstick.VirtualStickState
import dji.v5.manager.aircraft.virtualstick.VirtualStickStateListener
import dji.v5.manager.datacenter.MediaDataCenter
import dji.v5.manager.interfaces.ICameraStreamManager
import dji.v5.manager.interfaces.SDKManagerCallback
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.abs

/**
 * Traduit entre le kit DJI et [Vol], sans rien décider.
 * Un seul exemplaire pour toute la vie de l'application : le kit ne s'initialise qu'une fois.
 */
class Drone(private val contexte: Context, val garde: Garde) : Commandes {
    private companion object {
        const val TAG = "JarvisDrone"
        const val PERIODE = 50L // ms : 20 envois par seconde (DJI en demande 5 à 25)
        const val MANETTE = 66 // sur 660 : 10 % de course
        const val REESSAI_CLE = 10_000L // ms
        val PRINCIPAL = ComponentIndexType.LEFT_OR_MAIN
        val NORMAUX = setOf(FlightMode.VIRTUAL_STICK, FlightMode.GPS_NORMAL, FlightMode.TAKE_OFF_READY, FlightMode.UNKNOWN)
        val DECOLLAGES = setOf(FlightMode.AUTO_TAKE_OFF, FlightMode.MOTOR_START)
        val ATTERRISSAGES = setOf(FlightMode.AUTO_LANDING, FlightMode.ATTI_LANDING, FlightMode.FORCE_LANDING)
    }

    /** Chaque image compressée : (données, image clé, H.265). */
    @Volatile var surImage: ((ByteArray, Boolean, Boolean) -> Unit)? = null
    @Volatile var surEtat: ((String) -> Unit)? = null
    @Volatile var dernierEtat = "Je démarre le kit DJI…"
        private set

    val vol = Vol(this, garde, ::annoncer)
    private var demarre = false
    private var ecoute = false
    private var cameraEcoutee = false
    // Les appels au kit partent d'ici, hors du verrou de Vol : un kit lent ne peut pas retarder STOP.
    private val kit = Executors.newSingleThreadExecutor()
    private val horloge = Executors.newSingleThreadScheduledExecutor()
    private val fil = Handler(Looper.getMainLooper())
    private val cles get() = KeyManager.getInstance()
    private val sticks get() = VirtualStickManager.getInstance()

    fun maintenant() = SystemClock.elapsedRealtime()

    private fun annoncer(message: String) {
        dernierEtat = message
        surEtat?.invoke(message)
    }

    // ---------- Démarrage ----------
    @Synchronized fun demarrer() {
        if (demarre) return
        demarre = true
        SDKManager.getInstance().init(contexte, object : SDKManagerCallback {
            override fun onInitProcess(event: DJISDKInitEvent, totalProcess: Int) {
                if (event == DJISDKInitEvent.INITIALIZE_COMPLETE) SDKManager.getInstance().registerApp()
            }
            override fun onRegisterSuccess() {
                vol.noterPret()
                annoncer("Branche la télécommande et allume le drone")
                ecouter()
            }
            override fun onRegisterFailure(error: IDJIError) {
                annoncer("DJI refuse la clé : ${error.description()}. Vérifie internet, je réessaie…")
                fil.postDelayed({ if (!SDKManager.getInstance().isRegistered) SDKManager.getInstance().registerApp() }, REESSAI_CLE)
            }
            override fun onProductConnect(productId: Int) {
                vol.noterLiaison(true, maintenant())
                annoncer("Drone relié")
                ecouterCamera()
            }
            override fun onProductDisconnect(productId: Int) {
                vol.noterLiaison(false, maintenant())
                annoncer("Drone débranché")
            }
            override fun onProductChanged(productId: Int) {}
            override fun onDatabaseDownloadProgress(current: Long, total: Long) {}
            override fun onRemoteServerStateUpdated(serverState: ServerState) {}
            override fun onRemoteServerCompatibleError(error: IDJIError) {}
        })
        horloge.scheduleWithFixedDelay({
            try { vol.battement(maintenant()) } catch (e: Throwable) { Log.e(TAG, "battement", e) }
        }, PERIODE, PERIODE, TimeUnit.MILLISECONDS)
    }

    // ---------- Ce que dit le drone ----------
    private fun <T> suivre(cle: DJIKeyInfo<T>, index: ComponentIndexType? = null, noter: (T?) -> Unit) {
        val k = if (index == null) KeyTools.createKey(cle) else KeyTools.createKey(cle, index)
        cles.listen(k, this, true) { _, valeur -> noter(valeur) }
    }

    @Synchronized private fun ecouter() {
        if (ecoute) return
        ecoute = true
        suivre(FlightControllerKey.KeyAircraftLocation3D) { l ->
            vol.noterLieu(l?.latitude ?: Double.NaN, l?.longitude ?: Double.NaN, l?.altitude ?: Double.NaN, maintenant())
        }
        // DJI donne la vitesse en nord, est, bas.
        suivre(FlightControllerKey.KeyAircraftVelocity) { v ->
            vol.noterVitesse(v?.y ?: Double.NaN, v?.x ?: Double.NaN, v?.z?.let { -it } ?: Double.NaN, maintenant())
        }
        suivre(FlightControllerKey.KeyAircraftAttitude) { a -> if (a != null) vol.noterCap(a.yaw ?: Double.NaN, maintenant()) }
        suivre(FlightControllerKey.KeyHomeLocation) { l -> if (l != null) vol.noterMaison(l.latitude ?: Double.NaN, l.longitude ?: Double.NaN, maintenant()) }
        suivre(FlightControllerKey.KeyIsHomeLocationSet) { vol.noterMaisonFixee(it == true) }
        suivre(FlightControllerKey.KeyAreMotorsOn) { vol.noterMoteurs(it) }
        suivre(FlightControllerKey.KeyIsFlying) { vol.noterEnVol(it == true) }
        suivre(FlightControllerKey.KeyGPSSignalLevel) { vol.noterGps(niveau(it)) }
        suivre(FlightControllerKey.KeyCompassHasError) { vol.noterBoussole(it == true) }
        suivre(FlightControllerKey.KeyConnection) { vol.noterLiaison(it == true, maintenant()) }
        suivre(FlightControllerKey.KeyFlightMode) {
            Log.i(TAG, "mode : $it")
            vol.noterMode(modeDe(it), maintenant())
        }
        suivre(FlightControllerKey.KeyIsLandingConfirmationNeeded) { vol.noterConfirmation(it == true) }
        suivre(GimbalKey.KeyGimbalAttitude, PRINCIPAL) { vol.noterNacelle(it?.pitch) }
        suivre(BatteryKey.KeyChargeRemainingInPercent, PRINCIPAL) { vol.noterBatterie(it) }
        for (axe in listOf(
            RemoteControllerKey.KeyStickLeftHorizontal, RemoteControllerKey.KeyStickLeftVertical,
            RemoteControllerKey.KeyStickRightHorizontal, RemoteControllerKey.KeyStickRightVertical,
        )) suivre(axe) { if (it != null && abs(it) > MANETTE) vol.rendre("Tu as repris les manettes", maintenant()) }
        suivre(RemoteControllerKey.KeyPauseButtonDown) { if (it == true) vol.rendre("Pause sur la télécommande", maintenant()) }
        suivre(RemoteControllerKey.KeyGoHomeButtonDown) { if (it == true) vol.rendre("Retour demandé sur la télécommande", maintenant()) }
        sticks.setVirtualStickStateListener(object : VirtualStickStateListener {
            override fun onVirtualStickStateUpdate(etat: VirtualStickState) {
                Log.i(TAG, "pilotage : actif=${etat.isVirtualStickEnable} autorité=${etat.currentFlightControlAuthorityOwner}")
                vol.noterPilotage(etat.isVirtualStickEnable, maintenant())
            }
            override fun onChangeReasonUpdate(raison: FlightControlAuthorityChangeReason) {}
        })
    }

    private fun niveau(g: GPSSignalLevel?) = when (g) {
        GPSSignalLevel.LEVEL_5, GPSSignalLevel.LEVEL_10 -> 5
        GPSSignalLevel.LEVEL_4 -> 4
        GPSSignalLevel.LEVEL_3 -> 3
        GPSSignalLevel.LEVEL_2 -> 2
        GPSSignalLevel.LEVEL_1 -> 1
        else -> 0
    }

    private fun modeDe(m: FlightMode?) = when (m) {
        null, in NORMAUX -> ModeVol.NORMAL
        in DECOLLAGES -> ModeVol.DECOLLAGE
        in ATTERRISSAGES -> ModeVol.ATTERRISSAGE
        else -> ModeVol.AUTRE
    }

    @Synchronized private fun ecouterCamera() {
        if (cameraEcoutee) return
        cameraEcoutee = true
        val camera = MediaDataCenter.getInstance().cameraStreamManager
        camera.setKeepAliveDecoding(true)
        camera.addReceiveStreamListener(PRINCIPAL) { donnees, debut, longueur, info ->
            surImage?.invoke(donnees.copyOfRange(debut, debut + longueur), info.isKeyFrame, info.mimeType == ICameraStreamManager.MimeType.H265)
        }
    }

    fun demanderImageCle() {
        if (cameraEcoutee) MediaDataCenter.getInstance().cameraStreamManager.requestKeyFrame(PRINCIPAL)
    }

    fun lire(): String = JSONObject(vol.lecture(maintenant())).toString()

    // ---------- Ordres vers le drone ----------
    private fun raison(e: IDJIError) = (e.description() ?: e.errorCode() ?: "erreur inconnue").also { Log.w(TAG, "$e") }

    private fun versKit(agir: () -> Unit) = kit.execute { try { agir() } catch (e: Throwable) { Log.e(TAG, "kit", e) } }

    private fun fin(suite: (String?) -> Unit) = object : CommonCallbacks.CompletionCallback {
        override fun onSuccess() = suite(null)
        override fun onFailure(e: IDJIError) = suite(raison(e))
    }

    private fun agir(nom: String, cle: DJIActionKeyInfo<EmptyMsg, EmptyMsg>, suite: (String?) -> Unit) = versKit {
        cles.performAction(KeyTools.createKey(cle), object : CommonCallbacks.CompletionCallbackWithParam<EmptyMsg> {
            override fun onSuccess(r: EmptyMsg?) { Log.i(TAG, "$nom : accepté"); suite(null) }
            override fun onFailure(e: IDJIError) { Log.w(TAG, "$nom : refusé"); suite(raison(e)) }
        })
    }

    override fun activer(fin: (String?) -> Unit) = versKit {
        sticks.enableVirtualStick(this.fin { erreur ->
            if (erreur == null) sticks.setVirtualStickAdvancedModeEnabled(true)
            fin(erreur)
        })
    }
    override fun desactiver(fin: (String?) -> Unit) = versKit { sticks.disableVirtualStick(this.fin(fin)) }
    override fun decoller(fin: (String?) -> Unit) = agir("décollage", FlightControllerKey.KeyStartTakeoff, fin)
    override fun arreterDecollage(fin: (String?) -> Unit) = agir("annuler décollage", FlightControllerKey.KeyStopTakeoff, fin)
    override fun atterrir(fin: (String?) -> Unit) = agir("atterrissage", FlightControllerKey.KeyStartAutoLanding, fin)
    override fun arreterAtterrissage(fin: (String?) -> Unit) = agir("annuler atterrissage", FlightControllerKey.KeyStopAutoLanding, fin)
    override fun confirmerAtterrissage(fin: (String?) -> Unit) = agir("confirmer atterrissage", FlightControllerKey.KeyConfirmLanding, fin)

    override fun vitesses(v: Vitesses) = versKit { sticks.sendVirtualStickAdvancedParam(VirtualStickFlightControlParam().apply {
        rollPitchCoordinateSystem = FlightCoordinateSystem.GROUND
        rollPitchControlMode = RollPitchControlMode.VELOCITY
        verticalControlMode = VerticalControlMode.VELOCITY
        yawControlMode = YawControlMode.ANGULAR_VELOCITY
        roll = v.y // repère du sol, en vitesse : roll = nord, pitch = est
        pitch = v.x
        yaw = v.cap
        verticalThrottle = v.z
    }) }

    override fun nacelle(degresParSeconde: Double) = versKit { cles.performAction(
        KeyTools.createKey(GimbalKey.KeyRotateBySpeed, PRINCIPAL),
        GimbalSpeedRotation(degresParSeconde, 0.0, 0.0, CtrlInfo()),
        object : CommonCallbacks.CompletionCallbackWithParam<EmptyMsg> {
            override fun onSuccess(r: EmptyMsg?) {}
            override fun onFailure(e: IDJIError) { raison(e) }
        },
    ) }
}
