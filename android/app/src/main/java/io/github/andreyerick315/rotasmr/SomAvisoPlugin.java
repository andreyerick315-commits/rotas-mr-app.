package io.github.andreyerick315.rotasmr;

import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.media.AudioAttributes;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.List;

/**
 * Som do aviso do ônibus.
 * O Android guarda o som no CANAL de notificação e não deixa trocar depois de criado.
 * Por isso cada som novo vira um canal novo ("onibus_<n>") e os antigos são apagados.
 * O canal "onibus" (som padrão) é o do plugin LocalNotifications e não é mexido aqui.
 */
@CapacitorPlugin(name = "SomAviso")
public class SomAvisoPlugin extends Plugin {

    private static final String CANAL_PADRAO = "onibus";
    private static final String PREFIXO = "onibus_";
    private static final long MAX_BYTES = 5L * 1024 * 1024;

    private Ringtone tocando;
    private final Handler handler = new Handler(Looper.getMainLooper());

    // ------------------------------------------------------------ escolher toque de alarme do celular
    @PluginMethod
    public void escolherToque(PluginCall call) {
        Intent i = new Intent(RingtoneManager.ACTION_RINGTONE_PICKER);
        i.putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE, RingtoneManager.TYPE_ALARM);
        i.putExtra(RingtoneManager.EXTRA_RINGTONE_TITLE, "Som do aviso do ônibus");
        i.putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, false);
        i.putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_DEFAULT, true);
        String atual = call.getString("atual");
        if (atual != null && !atual.isEmpty()) i.putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI, Uri.parse(atual));
        startActivityForResult(call, i, "aoEscolherToque");
    }

    @ActivityCallback
    private void aoEscolherToque(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.resolve(cancelado());
            return;
        }
        Uri uri;
        if (Build.VERSION.SDK_INT >= 33) {
            uri = result.getData().getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI, Uri.class);
        } else {
            uri = result.getData().getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI);
        }
        if (uri == null) {
            call.resolve(cancelado());
            return;
        }
        JSObject r = new JSObject();
        r.put("uri", uri.toString());
        r.put("titulo", titulo(uri));
        call.resolve(r);
    }

    // ------------------------------------------------------------ escolher um áudio do celular
    @PluginMethod
    public void escolherArquivo(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("audio/*");
        startActivityForResult(call, i, "aoEscolherArquivo");
    }

    @ActivityCallback
    private void aoEscolherArquivo(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.resolve(cancelado());
            return;
        }
        Uri origem = result.getData().getData();
        try {
            String nome = nomeDoArquivo(origem);
            long tamanho = tamanhoDoArquivo(origem);
            if (tamanho > MAX_BYTES) {
                call.reject("O áudio tem mais de 5 MB. Escolha um som curto.", "GRANDE");
                return;
            }
            Uri copia = copiarParaSons(origem, nome);
            JSObject r = new JSObject();
            r.put("uri", copia.toString());
            r.put("titulo", nome);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Não consegui usar esse áudio: " + e.getMessage(), "ERRO", e);
        }
    }

    // A central de notificações do Android não consegue ler o arquivo direto da pasta de outro app,
    // então o áudio é copiado para a pasta pública de sons de notificação (Android 10+)
    // ou para a pasta do app com permissão de leitura para o sistema (Android 8 e 9).
    private Uri copiarParaSons(Uri origem, String nome) throws Exception {
        Context ctx = getContext();
        ContentResolver cr = ctx.getContentResolver();
        String mime = cr.getType(origem);
        if (mime == null) mime = "audio/mpeg";
        String arquivo = "VaiEVolta_" + System.currentTimeMillis() + extensao(nome);
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.Audio.Media.DISPLAY_NAME, arquivo);
            v.put(MediaStore.Audio.Media.TITLE, nome);
            v.put(MediaStore.Audio.Media.MIME_TYPE, mime);
            v.put(MediaStore.Audio.Media.RELATIVE_PATH, Environment.DIRECTORY_NOTIFICATIONS + "/VaiEVolta");
            v.put(MediaStore.Audio.Media.IS_NOTIFICATION, 1);
            v.put(MediaStore.Audio.Media.IS_PENDING, 1);
            Uri destino = cr.insert(MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v);
            if (destino == null) throw new Exception("sem espaço para o som");
            try (InputStream in = cr.openInputStream(origem); OutputStream out = cr.openOutputStream(destino)) {
                copiar(in, out);
            }
            ContentValues fim = new ContentValues();
            fim.put(MediaStore.Audio.Media.IS_PENDING, 0);
            cr.update(destino, fim, null, null);
            return destino;
        }
        File pasta = new File(ctx.getExternalFilesDir(null), "sons");
        if (!pasta.exists() && !pasta.mkdirs()) throw new Exception("sem pasta para o som");
        File f = new File(pasta, arquivo);
        try (InputStream in = cr.openInputStream(origem); OutputStream out = new FileOutputStream(f)) {
            copiar(in, out);
        }
        Uri u = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", f);
        ctx.grantUriPermission("com.android.systemui", u, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return u;
    }

    // ------------------------------------------------------------ usar o som (cria o canal)
    @PluginMethod
    public void aplicar(PluginCall call) {
        if (Build.VERSION.SDK_INT < 26) {
            JSObject r = new JSObject();
            r.put("canal", CANAL_PADRAO);
            call.resolve(r);
            return;
        }
        NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        String uriTxt = call.getString("uri");
        String canal = CANAL_PADRAO;
        if (uriTxt != null && !uriTxt.isEmpty()) {
            canal = PREFIXO + System.currentTimeMillis();
            NotificationChannel ch = new NotificationChannel(canal, "Avisos do ônibus", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Lembretes antes de o ônibus passar e sinais de chegada");
            AudioAttributes aa = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
            ch.setSound(Uri.parse(uriTxt), aa);
            ch.enableVibration(true);
            ch.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
        // apaga os canais de som antigos
        List<NotificationChannel> todos = nm.getNotificationChannels();
        for (NotificationChannel c : todos) {
            if (c.getId().startsWith(PREFIXO) && !c.getId().equals(canal)) nm.deleteNotificationChannel(c.getId());
        }
        JSObject r = new JSObject();
        r.put("canal", canal);
        call.resolve(r);
    }

    // Apaga um som copiado pelo app (quando a pessoa troca de som). Só mexe nos arquivos do próprio app.
    @PluginMethod
    public void apagarCopia(PluginCall call) {
        String uriTxt = call.getString("uri");
        try {
            if (uriTxt != null && !uriTxt.isEmpty()) {
                Uri u = Uri.parse(uriTxt);
                String dono = u.getAuthority();
                // Android 10+: só consegue apagar o que o próprio app gravou; o resto dá erro e é ignorado.
                if ((getContext().getPackageName() + ".fileprovider").equals(dono) || "media".equals(dono)) {
                    getContext().getContentResolver().delete(u, null, null);
                }
            }
        } catch (Exception ignorado) {
            // outro app ou já apagado: tudo bem
        }
        call.resolve();
    }

    // ------------------------------------------------------------ ouvir antes de escolher
    @PluginMethod
    public void tocar(PluginCall call) {
        parar();
        String uriTxt = call.getString("uri");
        Uri u = uriTxt == null || uriTxt.isEmpty()
            ? RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            : Uri.parse(uriTxt);
        try {
            tocando = RingtoneManager.getRingtone(getContext(), u);
            if (tocando == null) {
                call.reject("Esse som não abre neste celular.", "SEM_SOM");
                return;
            }
            tocando.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build());
            tocando.play();
            handler.postDelayed(this::parar, 5000);
            call.resolve();
        } catch (Exception e) {
            call.reject("Não consegui tocar o som.", "ERRO", e);
        }
    }

    @PluginMethod
    public void pararSom(PluginCall call) {
        parar();
        call.resolve();
    }

    private void parar() {
        handler.removeCallbacksAndMessages(null);
        if (tocando != null) {
            try { tocando.stop(); } catch (Exception ignorado) { }
            tocando = null;
        }
    }

    // ------------------------------------------------------------ utilidades
    private JSObject cancelado() {
        JSObject r = new JSObject();
        r.put("cancelado", true);
        return r;
    }

    private String titulo(Uri uri) {
        try {
            Ringtone r = RingtoneManager.getRingtone(getContext(), uri);
            if (r != null) return r.getTitle(getContext());
        } catch (Exception ignorado) { }
        return "Toque do celular";
    }

    private String nomeDoArquivo(Uri uri) {
        try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getString(0);
        } catch (Exception ignorado) { }
        return "Som personalizado";
    }

    private long tamanhoDoArquivo(Uri uri) {
        try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.SIZE }, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getLong(0);
        } catch (Exception ignorado) { }
        return 0;
    }

    private static String extensao(String nome) {
        int p = nome == null ? -1 : nome.lastIndexOf('.');
        if (p < 0 || nome.length() - p > 6) return ".mp3";
        return nome.substring(p).toLowerCase();
    }

    private static void copiar(InputStream in, OutputStream out) throws Exception {
        if (in == null || out == null) throw new Exception("arquivo não abriu");
        byte[] buf = new byte[16384];
        long total = 0;
        int n;
        while ((n = in.read(buf)) > 0) {
            total += n;
            if (total > MAX_BYTES) throw new Exception("áudio maior que 5 MB");
            out.write(buf, 0, n);
        }
    }
}
