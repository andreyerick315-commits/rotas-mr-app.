package io.github.andreyerick315.rotasmr;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SomAvisoPlugin.class); // som do aviso (escolher toque/áudio)
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
