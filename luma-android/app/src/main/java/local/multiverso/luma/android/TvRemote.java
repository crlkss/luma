package local.multiverso.luma.android;

import android.os.Build;
import android.view.KeyEvent;
import android.view.WindowInsets;
import android.view.inputmethod.InputMethodManager;
import android.webkit.WebView;

final class TvRemote {
    private TvRemote(){}

    static boolean dispatch(WebView web,KeyEvent event){
        String direction=switch(event.getKeyCode()){
            case KeyEvent.KEYCODE_DPAD_UP -> "up";
            case KeyEvent.KEYCODE_DPAD_DOWN -> "down";
            case KeyEvent.KEYCODE_DPAD_LEFT -> "left";
            case KeyEvent.KEYCODE_DPAD_RIGHT -> "right";
            case KeyEvent.KEYCODE_DPAD_CENTER,KeyEvent.KEYCODE_ENTER -> "select";
            default -> null;
        };
        if(direction==null)return false;
        var insets=web.getRootWindowInsets();
        if(Build.VERSION.SDK_INT>=30&&insets!=null&&insets.isVisible(WindowInsets.Type.ime()))return false;
        if(event.getAction()==KeyEvent.ACTION_DOWN&&(!direction.equals("select")||event.getRepeatCount()==0)){
            web.evaluateJavascript("window.lumaTvKey?.('"+direction+"')",value->{
                if("\"edit\"".equals(value))web.getContext().getSystemService(InputMethodManager.class)
                    .showSoftInput(web,InputMethodManager.SHOW_IMPLICIT);
            });
        }
        return true;
    }
}
