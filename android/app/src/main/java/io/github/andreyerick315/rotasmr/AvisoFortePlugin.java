package io.github.andreyerick315.rotasmr;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/**
 * Aviso "sem som" para pessoas surdas: vibração forte e tela cheia por cima do bloqueio.
 * Agenda com AlarmManager; na hora o AvisoReceiver mostra uma notificação de alarme com fullScreenIntent
 * que abre o app (MainActivity) por cima da tela bloqueada, e o app mostra a tela piscando.
 */
@CapacitorPlugin(name = "AvisoForte")
public class AvisoFortePlugin extends Plugin {

    static final String PREFS = "avisoForte";
    static final String ACAO = "io.github.andreyerick315.rotasmr.AVISO";
    static volatile String pendente = null; // aviso que abriu o app (JSON)
    static AvisoFortePlugin instancia = null;
    private Vibrator vib;

    @Override
    public void load() { instancia = this; }

    static void chegouAviso(String json) {
        pendente = json;
        AvisoFortePlugin p = instancia;
        if (p != null) {
            try {
                JSObject o = new JSObject(json);
                p.notifyListeners("aviso", o, true);
            } catch (Exception ignorado) { }
        }
    }

    @PluginMethod
    public void agendar(PluginCall call) {
        JSArray avisos = call.getArray("avisos");
        if (avisos == null) { call.resolve(); return; }
        Context ctx = getContext();
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        SharedPreferences.Editor ed = sp.edit();
        try {
            List<JSONObject> lista = avisos.toList();
            for (JSONObject a : lista) {
                int id = a.getInt("id");
                long quando = a.getLong("quando");
                if (quando <= System.currentTimeMillis()) continue;
                PendingIntent pi = pendenteAlarme(ctx, id, a.toString());
                boolean exato = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
                if (exato) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, quando, pi);
                else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, quando, pi);
                ed.putString(String.valueOf(id), a.toString());
            }
            ed.apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("Não consegui agendar o aviso: " + e.getMessage(), "ERRO", e);
        }
    }

    static PendingIntent pendenteAlarme(Context ctx, int id, String json) {
        Intent i = new Intent(ctx, AvisoReceiver.class);
        i.setAction(ACAO);
        i.putExtra("aviso", json);
        i.putExtra("id", id);
        return PendingIntent.getBroadcast(ctx, id, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ids: lista; ou desde: cancela todos com id >= desde
    @PluginMethod
    public void cancelar(PluginCall call) {
        Context ctx = getContext();
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        SharedPreferences.Editor ed = sp.edit();
        List<Integer> alvo = new ArrayList<>();
        try {
            JSArray ids = call.getArray("ids");
            if (ids != null) for (Object o : ids.toList()) alvo.add(((Number) o).intValue());
            Integer desde = call.getInt("desde");
            if (desde != null) {
                Iterator<String> it = sp.getAll().keySet().iterator();
                while (it.hasNext()) { int id = Integer.parseInt(it.next()); if (id >= desde) alvo.add(id); }
            }
        } catch (Exception ignorado) { }
        for (int id : alvo) {
            String json = sp.getString(String.valueOf(id), "{}");
            am.cancel(pendenteAlarme(ctx, id, json));
            ed.remove(String.valueOf(id));
        }
        ed.apply();
        call.resolve();
    }

    @PluginMethod
    public void vibrar(PluginCall call) {
        try {
            JSArray p = call.getArray("padrao");
            List<Object> l = p == null ? new ArrayList<>() : p.toList();
            long[] padrao = new long[l.size()];
            for (int i = 0; i < l.size(); i++) padrao[i] = ((Number) l.get(i)).longValue();
            if (padrao.length == 0) padrao = new long[] { 0, 800, 300, 800, 300, 1500 };
            vib = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
            Boolean repetir = call.getBoolean("repetir", false);
            if (Build.VERSION.SDK_INT >= 26) vib.vibrate(VibrationEffect.createWaveform(padrao, repetir ? 0 : -1));
            else vib.vibrate(padrao, repetir ? 0 : -1);
        } catch (Exception ignorado) { }
        call.resolve();
    }

    @PluginMethod
    public void pararVibrar(PluginCall call) {
        try {
            if (vib == null) vib = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
            vib.cancel();
        } catch (Exception ignorado) { }
        call.resolve();
    }

    // O aviso que abriu o app (se houver). Depois de lido, some.
    @PluginMethod
    public void avisoAberto(PluginCall call) {
        JSObject r = new JSObject();
        String p = pendente;
        pendente = null;
        if (p != null) {
            try { r.put("aviso", new JSObject(p)); } catch (Exception ignorado) { }
        }
        call.resolve(r);
    }

    // Depois que a pessoa tocou em "VI": o app volta a respeitar a tela bloqueada.
    @PluginMethod
    public void liberarTela(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= 27) { getActivity().setShowWhenLocked(false); getActivity().setTurnScreenOn(false); }
        });
        call.resolve();
    }

    @PluginMethod
    public void podeTelaCheia(PluginCall call) {
        boolean pode = true;
        if (Build.VERSION.SDK_INT >= 34) {
            NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            pode = nm.canUseFullScreenIntent();
        }
        JSObject r = new JSObject();
        r.put("pode", pode);
        call.resolve(r);
    }

    @PluginMethod
    public void abrirPermissaoTelaCheia(PluginCall call) {
        try {
            Intent i;
            if (Build.VERSION.SDK_INT >= 34) i = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getContext().getPackageName()));
            else i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception ignorado) { }
        call.resolve();
    }

    // Abre as configurações de acessibilidade (para ligar o flash nas notificações).
    @PluginMethod
    public void abrirAcessibilidade(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception ignorado) { }
        call.resolve();
    }
}
