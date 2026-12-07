package app.nightshop;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Opens the app when the dialed secret code (*#*#code#*#*) matches the one saved in Shadow settings. */
public class SecretCodeReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getData() == null) return;
        String dialed = intent.getData().getHost();
        String saved = context.getSharedPreferences("shadow", Context.MODE_PRIVATE).getString("code", "");
        if (dialed == null || saved.isEmpty() || !saved.equals(dialed)) return;
        Intent open = new Intent(context, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        context.startActivity(open);
    }
}
