package local.multiverso.luma.android;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.widget.ProgressBar;

/** Read-only elapsed and buffered progress for the TV transport. */
@android.annotation.SuppressLint("AppCompatCustomView")
final class TvTimeline extends ProgressBar {
    private final Paint ink=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float halfThickness;

    TvTimeline(Context context){
        this(context,5);
    }

    TvTimeline(Context context,int thicknessDp){
        super(context,null,android.R.attr.progressBarStyleHorizontal);
        halfThickness=getResources().getDisplayMetrics().density*thicknessDp/2f;
        setFocusable(false);
        setBackground(null);
    }

    @Override protected synchronized void onDraw(Canvas canvas){
        float left=getPaddingLeft();
        float right=getWidth()-getPaddingRight();
        if(right<=left)return;
        float center=getHeight()/2f;
        float maximum=Math.max(1,getMax());
        float played=left+(right-left)*getProgress()/maximum;
        float cached=left+(right-left)*Math.max(getProgress(),getSecondaryProgress())/maximum;
        segment(canvas,left,right,center,halfThickness,0x4cffffff);
        segment(canvas,left,cached,center,halfThickness,0x75ffffff);
        segment(canvas,left,played,center,halfThickness,0xfffafafa);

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
