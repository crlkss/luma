package local.multiverso.luma.android;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** AndroidKeyStore backed per-install credential storage. */
final class Vault {
    private static final String ALIAS = "LumaVaultV1";
    private final SharedPreferences prefs;
    Vault(Context context) {
        prefs = context.getSharedPreferences("luma-vault",Context.MODE_PRIVATE);
    }

    private synchronized SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS,null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    boolean contains(String name){return prefs.contains(name);}

    String get(String name) throws Exception {
        String value = prefs.getString(name,null);
        if (value == null) return "";
        ByteBuffer buffer = ByteBuffer.wrap(Base64.decode(value,Base64.NO_WRAP));
        byte[] iv = new byte[12];
        buffer.get(iv);
        byte[] data = new byte[buffer.remaining()];
        buffer.get(data);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,iv));
        cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
        return new String(cipher.doFinal(data),StandardCharsets.UTF_8);
    }

    void put(String name,String value) throws Exception {
        if (value.isEmpty()) {
            prefs.edit().remove(name).apply();
            return;
        }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE,key());
        cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
        byte[] data = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        byte[] merged = ByteBuffer.allocate(12 + data.length).put(cipher.getIV()).put(data).array();
        prefs.edit().putString(name,Base64.encodeToString(merged,Base64.NO_WRAP)).apply();
    }
}

