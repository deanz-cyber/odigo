import java.io.File;
import java.security.*;
import java.security.cert.X509Certificate;
import java.util.HexFormat;

class CheckAndroidKey {
    public static void main(String[] args) {
        try {
            var store = KeyStore.getInstance(new File(System.getenv("ODIGO_ANDROID_KEYSTORE")),
                System.getenv("ODIGO_ANDROID_STORE_PASSWORD").toCharArray());
            var alias = System.getenv("ODIGO_ANDROID_KEY_ALIAS");
            if (!(store.getKey(alias, System.getenv("ODIGO_ANDROID_KEY_PASSWORD").toCharArray()) instanceof PrivateKey))
                throw new KeyStoreException();
            var cert = (X509Certificate) store.getCertificate(alias);
            cert.checkValidity();
            if (cert.getSubjectX500Principal().getName().contains("CN=Android Debug")) throw new KeyStoreException();
            System.out.println(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(cert.getEncoded())));
        } catch (Exception e) {
            System.exit(1);
        }
    }
}
