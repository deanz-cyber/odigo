package place.run.odigo.mobile;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.JSObject;
import com.getcapacitor.annotation.CapacitorPlugin;
import android.content.pm.PackageInfo;
@CapacitorPlugin(name = "OdigoInfo")
public class OdigoInfoPlugin extends Plugin {
    @PluginMethod public void info(PluginCall call) {
        try {
            PackageInfo p = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject result = new JSObject();
            result.put("version", p.versionName);
            result.put("build", androidx.core.content.pm.PackageInfoCompat.getLongVersionCode(p));
            result.put("channel", "beta");
            call.resolve(result);
        } catch (Exception e) { call.reject("Version unavailable"); }
    }
}
