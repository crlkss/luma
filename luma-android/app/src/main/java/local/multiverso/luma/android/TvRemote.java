package local.multiverso.luma.android;

import android.view.KeyEvent;
import android.webkit.WebView;

final class TvRemote {
    private long lastRepeatAt;

    boolean dispatch(WebView web,KeyEvent event){
        String direction=switch(event.getKeyCode()){
            case KeyEvent.KEYCODE_DPAD_UP -> "up";
            case KeyEvent.KEYCODE_DPAD_DOWN -> "down";
            case KeyEvent.KEYCODE_DPAD_LEFT -> "left";
            case KeyEvent.KEYCODE_DPAD_RIGHT -> "right";
            case KeyEvent.KEYCODE_DPAD_CENTER,KeyEvent.KEYCODE_ENTER -> "select";
            default -> null;
        };
        if(direction==null)return false;
        if(event.getAction()==KeyEvent.ACTION_DOWN){
            boolean repeat=event.getRepeatCount()>0;
            if(repeat&&(direction.equals("select")||event.getEventTime()-lastRepeatAt<72))return true;
            lastRepeatAt=event.getEventTime();
            web.evaluateJavascript("window.lumaTvKey?.('"+direction+"',"+repeat+")",null);
        }
        return true;
    }
}
