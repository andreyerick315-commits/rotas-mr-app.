package io.github.andreyerick315.rotasmr;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import org.json.JSONObject;

/** Na hora do aviso "sem som": notificação de alarme que vibra forte e abre o app por cima do bloqueio. */
public class AvisoReceiver extends BroadcastReceiver {
    static final String CANAL = "onibus_surdo";
    static final long[] VIBRA = { 0, 900, 300, 900, 300, 900, 300, 1800, 500, 900, 300, 900 };

    @Override
    public void onReceive(Context ctx, Intent intent) {
        String json = intent.getStringExtra("aviso");
        int id = intent.getIntExtra("id", 1);
        ctx.getSharedPreferences(AvisoFortePlugin.PREFS, Context.MODE_PRIVATE).edit().remove(String.valueOf(id)).apply();
        String titulo = "🚌 Seu ônibus está chegando", texto = "";
        try { JSONObject o = new JSONObject(json); titulo = o.optString("titulo", titulo); texto = o.optString("texto", ""); } catch (Exception ignorado) { }

        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CANAL) == null) {
            NotificationChannel ch = new NotificationChannel(CANAL, "Aviso sem som (vibrar e piscar)", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Para quem não escuta o aviso: vibração forte e tela cheia");
            ch.enableVibration(true);
            ch.setVibrationPattern(VIBRA);
            ch.setSound(null, (AudioAttributes) null);
            ch.enableLights(true);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
        Intent abrir = new Intent(ctx, MainActivity.class);
        abrir.setAction(AvisoFortePlugin.ACAO);
        abrir.putExtra("aviso", json);
        abrir.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(ctx, id, abrir, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        int icone = ctx.getResources().getIdentifier("ic_stat_onibus", "drawable", ctx.getPackageName());
        if (icone == 0) icone = ctx.getApplicationInfo().icon;
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CANAL)
            .setSmallIcon(icone)
            .setContentTitle(titulo)
            .setContentText(texto)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(texto))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setVibrate(VIBRA)
            .setColor(0xFF1FA2AE)
            .setContentIntent(pi)
            .setFullScreenIntent(pi, true)
            .setAutoCancel(true);
        try { nm.notify(id, b.build()); } catch (SecurityException ignorado) { /* sem permissão de notificação */ }
    }
}
