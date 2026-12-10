package local.multiverso.luma.android;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Process;
import android.webkit.WebView;
import java.util.Set;

/** Small local report. No account, media, URL, message or raw system logs are collected. */
final class TvDiagnostics {
    private static final Set<String> STAGES=Set.of("starting","web-ready","profile-picker","profile-selected",
        "profile-loading","profile-ready","catalog-loading","catalog-ready","title-detail","release-notes","player-opening");
    private static final Set<String> WEB_ERRORS=Set.of("Error","TypeError","ReferenceError","SyntaxError",
        "RangeError","NetworkError","QuotaExceededError","NotSupportedError","SecurityError");
    private static boolean installed;
    private static String stage="starting";
    private final Context context;
    private final SharedPreferences data;

    TvDiagnostics(Context context){
        this.context=context.getApplicationContext();
        data=this.context.getSharedPreferences("luma-tv-diagnostics",Context.MODE_PRIVATE);
    }

    synchronized static void install(Context context){
        if(installed)return;
        installed=true;
        TvDiagnostics report=new TvDiagnostics(context);
        int previousPid=report.data.getInt("pid",0);
        if(previousPid!=0&&previousPid!=Process.myPid()){
            report.data.edit().putInt("previousPid",previousPid)
                .putString("previousStage",report.data.getString("stage","starting")).apply();
        }
        Thread.UncaughtExceptionHandler previous=Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread,error)->{
            try{
                String label="Android: "+error.getClass().getSimpleName();
                for(StackTraceElement frame:error.getStackTrace()){
                    if(!frame.getClassName().startsWith("local.multiverso.luma.android."))continue;
                    label+=" · "+frame.getClassName().substring(frame.getClassName().lastIndexOf('.')+1)
                        +"."+frame.getMethodName()+":"+frame.getLineNumber();
                    break;
                }
                report.event(label,true);
            }
            finally{
                if(previous!=null)previous.uncaughtException(thread,error);
                else Process.killProcess(Process.myPid());
            }
        });
        report.stage("starting");
    }

    void stage(String value){
        if(!STAGES.contains(value))return;
        synchronized(TvDiagnostics.class){stage=value;}
        data.edit().putString("stage",value).putInt("pid",Process.myPid()).apply();
    }

    void webError(String value,String frame){
        String label="WebView JavaScript: "+(WEB_ERRORS.contains(value)?value:"Error");
        if(frame.matches("[a-zA-Z0-9_-]{1,80}\\.js:[0-9]{1,8}:[0-9]{1,8}"))label+=" · "+frame;
        event(label,false);
    }

    void rendererGone(boolean crashed){
        event(crashed?"WebView: fallo del renderizador":"WebView: renderizador terminado por el sistema",true);
    }

    private void event(String label,boolean immediate){
        synchronized(TvDiagnostics.class){
            String detail=label+" · etapa "+stage;
            var edit=data.edit().putString("event",detail).putLong("eventAt",System.currentTimeMillis());
            if(immediate)edit.commit();else edit.apply();
        }
    }

    String report(){
        StringBuilder result=new StringBuilder("Diagnóstico de Luma TV ").append(BuildConfig.VERSION_NAME)
            .append("\nDispositivo: ").append(Build.MANUFACTURER).append(' ').append(Build.MODEL)
            .append("\nAndroid API: ").append(Build.VERSION.SDK_INT);
        var web=WebView.getCurrentWebViewPackage();
        if(web!=null)result.append("\nWebView: ").append(web.packageName).append(' ').append(web.versionName);
        result.append("\nÚltimo evento registrado: ").append(data.getString("event","Ninguno"));
        long time=data.getLong("eventAt",0);
        if(time>0)result.append("\nFecha del evento: ").append(new java.util.Date(time));
        result.append("\nEtapa actual: ").append(data.getString("stage","starting"));
        if(Build.VERSION.SDK_INT>=30){
            var manager=context.getSystemService(ActivityManager.class);
            try{
                if(manager!=null)for(ApplicationExitInfo exit:manager.getHistoricalProcessExitReasons(null,0,8)){
                    if(!context.getPackageName().equals(exit.getProcessName()))continue;
                    int reason=exit.getReason();
                    String label=switch(reason){
                        case ApplicationExitInfo.REASON_LOW_MEMORY -> "Memoria insuficiente";
                        case ApplicationExitInfo.REASON_CRASH -> "Fallo de Android";
                        case ApplicationExitInfo.REASON_CRASH_NATIVE -> "Fallo nativo";
                        case ApplicationExitInfo.REASON_ANR -> "La app dejó de responder";
                        case ApplicationExitInfo.REASON_SIGNALED -> "Proceso terminado por señal";
                        default -> "";
                    };
                    if(label.isEmpty())continue;
                    result.append("\nÚltimo cierre anormal de Android: ").append(label)
                        .append(" · ").append(new java.util.Date(exit.getTimestamp()));
                    if(exit.getPid()==data.getInt("previousPid",0))
                        result.append("\nEtapa antes del cierre: ").append(data.getString("previousStage","starting"));
                    break;
                }
            }catch(RuntimeException ignored){/* Some Fire OS versions omit exit history. */}
        }
        return result.toString();
    }
}
