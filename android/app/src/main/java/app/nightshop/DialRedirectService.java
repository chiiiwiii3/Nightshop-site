package app.nightshop;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.telecom.CallRedirectionService;
import android.telecom.PhoneAccountHandle;

/** If the number being dialed is the member's secret number, cancel the call and open the app instead. Anything else dials normally. */
@android.annotation.TargetApi(Build.VERSION_CODES.Q)
public class DialRedirectService extends CallRedirectionService {
    @Override
    public void onPlaceCall(Uri handle, PhoneAccountHandle initialPhoneAccount, boolean allowInteractiveResponse) {
        String dialed = handle == null ? "" : handle.getSchemeSpecificPart();
        String digits = dialed == null ? "" : dialed.replaceAll("[^0-9]", "");
        String saved = getSharedPreferences("shadow", Context.MODE_PRIVATE).getString("code", "");
        if (!saved.isEmpty() && saved.equals(digits) && !"sip".equals(handle.getScheme())) {
            cancelCall();
            Intent open = new Intent(this, MainActivity.class);
            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            try { startActivity(open); } catch (Exception ignored) { }
        } else {
            placeCallUnmodified();
        }
    }
}
