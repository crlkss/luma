package local.multiverso.luma.android;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.widget.ProgressBar;

/** Read-only elapsed and buffered progress for the TV transport. */
@android.annotation.SuppressLint("AppCompatCustomView")
final class TvTimeline extends ProgressBar {
    private final Paint ink=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float density;

    TvTimeline(Context context){
        super(context,null,android.R.attr.progressBarStyleHorizontal);
        density=getResources().getDisplayMetrics().density;
        setFocusable(false);
        setBackground(null);
    }

    @Override protected synchronized void onDraw(Canvas canvas){
        float left=getPaddingLeft();
        float right=getWidth()-getPaddingRight();
        if(right<=left)return;
        float center=getHeight()/2f;
        float half=density*2.5f;
        float maximum=Math.max(1,getMax());
        float played=left+(right-left)*getProgress()/maximum;
        float cached=left+(right-left)*Math.max(getProgress(),getSecondaryProgress())/maximum;
        segment(canvas,left,right,center,half,0x4cffffff);
        segment(canvas,left,cached,center,half,0x75ffffff);
        segment(canvas,left,played,center,half,0xfffafafa);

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

}
