package io.github.andreyerick315.rotasmr;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SomAvisoPlugin.class);   // som do aviso (escolher toque/áudio)
        registerPlugin(AvisoFortePlugin.class); // aviso sem som (vibrar e tela cheia) para pessoas surdas
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        verAviso(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        verAviso(intent);
    }

    // Aberto pelo aviso "sem som": mostra por cima da tela bloqueada e acende a tela.
    private void verAviso(Intent intent) {
        if (intent == null || !AvisoFortePlugin.ACAO.equals(intent.getAction())) return;
        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true); }
        String json = intent.getStringExtra("aviso");
        if (json != null) AvisoFortePlugin.chegouAviso(json);
        intent.setAction(null);
    }
}
