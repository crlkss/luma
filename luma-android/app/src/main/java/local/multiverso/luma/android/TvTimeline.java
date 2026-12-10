package local.multiverso.luma.android;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.view.MotionEvent;
import android.widget.SeekBar;

/** TV ruler with native seek accessibility and a shape that reads from the sofa. */
@android.annotation.SuppressLint("AppCompatCustomView")
final class TvTimeline extends SeekBar {
    private final Paint ink=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float density;

    TvTimeline(Context context){
        super(context);
        density=getResources().getDisplayMetrics().density;
        setThumb(null);
        setBackground(null);
    }

    @Override protected synchronized void onDraw(Canvas canvas){
        float left=getPaddingLeft()+density*8;
        float right=getWidth()-getPaddingRight()-density*8;
        if(right<=left)return;
        float center=getHeight()/2f;
        boolean focused=hasFocus()&&isEnabled();
        float half=density*(focused?3.5f:2.5f);
        float maximum=Math.max(1,getMax());
        float played=left+(right-left)*getProgress()/maximum;
        float cached=left+(right-left)*Math.max(getProgress(),getSecondaryProgress())/maximum;
        segment(canvas,left,right,center,half,0x4cffffff);
        segment(canvas,left,cached,center,half,0x75ffffff);
        segment(canvas,left,played,center,half,0xfffafafa);
        if(isEnabled()){
            if(focused){
                ink.setColor(0x35ffffff);
                canvas.drawCircle(played,center,11*density,ink);
            }
            ink.setColor(0xffffffff);
            canvas.drawCircle(played,center,(focused?6.5f:4.5f)*density,ink);
        }
    }

    private void segment(Canvas canvas,float left,float right,float center,float half,int color){
        if(right<=left)return;
        ink.setColor(color);
        canvas.drawRoundRect(left,center-half,right,center+half,half,half,ink);
    }

    @Override public synchronized void setProgress(int progress){
        if(progress==getProgress())return;
        super.setProgress(progress);
        invalidate();
    }

    @Override public synchronized void setSecondaryProgress(int progress){
        if(progress==getSecondaryProgress())return;
        super.setSecondaryProgress(progress);
        invalidate();
    }

    @Override protected void drawableStateChanged(){
        super.drawableStateChanged();
        invalidate();
    }

    @Override public boolean onTouchEvent(MotionEvent event){
        boolean handled=super.onTouchEvent(event);
        if(handled)invalidate();
        return handled;
    }
}
