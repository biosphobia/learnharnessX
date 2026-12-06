package ai.learnharness.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Foreground service that keeps the app process, and with it the server
 * child, alive while the learner is in another app. Agent turns and
 * background jobs are server-owned, so they continue. Swiping the app away
 * or tapping Stop ends the server.
 */
class ServerService : Service() {
	override fun onBind(intent: Intent?): IBinder? = null

	override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
		if (intent?.action == ACTION_STOP) {
			ServerRuntime.stop(this)
			stopForeground(STOP_FOREGROUND_REMOVE)
			stopSelf()
			sendBroadcast(Intent(ACTION_STOPPED).setPackage(packageName))
			return START_NOT_STICKY
		}
		val notification = buildNotification()
		if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
			startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
		} else {
			startForeground(NOTIFICATION_ID, notification)
		}
		ServerRuntime.start(this)
		// Not sticky: a server restarted without its window would hold the
		// data directory with nobody to talk to.
		return START_NOT_STICKY
	}

	override fun onTaskRemoved(rootIntent: Intent?) {
		ServerRuntime.stop(this)
		stopForeground(STOP_FOREGROUND_REMOVE)
		stopSelf()
	}

	override fun onDestroy() {
		ServerRuntime.stop(this)
		super.onDestroy()
	}

	private fun buildNotification(): Notification {
		val manager = getSystemService(NotificationManager::class.java)
		val channel = NotificationChannel(CHANNEL_ID, getString(R.string.server_channel_name), NotificationManager.IMPORTANCE_LOW)
		channel.description = getString(R.string.server_channel_description)
		channel.setShowBadge(false)
		manager.createNotificationChannel(channel)

		val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
		val stop = PendingIntent.getService(this, 1, Intent(this, ServerService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
		return Notification.Builder(this, CHANNEL_ID)
			.setSmallIcon(R.drawable.ic_notification)
			.setContentTitle(getString(R.string.server_notification_title))
			.setContentText(getString(R.string.server_notification_text))
			.setContentIntent(open)
			.setOngoing(true)
			.addAction(Notification.Action.Builder(null, getString(R.string.server_notification_stop), stop).build())
			.build()
	}

	companion object {
		private const val CHANNEL_ID = "server"
		private const val NOTIFICATION_ID = 1
		const val ACTION_STOP = "ai.learnharness.android.STOP_SERVER"
		const val ACTION_STOPPED = "ai.learnharness.android.SERVER_STOPPED"

		fun start(context: Context) {
			context.startForegroundService(Intent(context, ServerService::class.java))
		}
	}
}
