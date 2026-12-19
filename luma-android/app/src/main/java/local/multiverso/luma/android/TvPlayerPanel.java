package local.multiverso.luma.android;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Color;
import android.graphics.drawable.StateListDrawable;
import android.view.*;
import android.widget.*;
import java.util.List;

/** A remote-first side panel. ListView only lays out the visible options. */
final class TvPlayerPanel {
    private TvPlayerPanel() {}

    static Dialog show(Activity activity,String title,List<PlayerControls.Choice> options){
        Dialog dialog=new Dialog(activity);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        LinearLayout panel=new LinearLayout(activity);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(activity,18),dp(activity,17),dp(activity,18),dp(activity,15));
        var panelBackground=PlayerControls.shape(activity,0xff151517,22);
        panelBackground.setStroke(dp(activity,1),0xff3b3b40);
        panel.setBackground(panelBackground);

        LinearLayout header=new LinearLayout(activity);
        header.setGravity(Gravity.CENTER_VERTICAL);
        var glyph=new ImageView(activity);
        glyph.setImageDrawable(new PlayerControls.Symbol(activity,headingIcon(title)));
        glyph.setBackground(PlayerControls.shape(activity,0xff2a2a2d,12));
        int inset=dp(activity,9);
        glyph.setPadding(inset,inset,inset,inset);
        glyph.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        var glyphSize=new LinearLayout.LayoutParams(dp(activity,41),dp(activity,41));
        glyphSize.setMarginEnd(dp(activity,11));
        header.addView(glyph,glyphSize);
        TextView heading=PlayerControls.label(activity,title,22,true);
        heading.setMaxLines(2);
        heading.setEllipsize(android.text.TextUtils.TruncateAt.END);
        androidx.core.view.ViewCompat.setAccessibilityHeading(heading,true);
        header.addView(heading,new LinearLayout.LayoutParams(0,-2,1));
        var close=new PlayerControls.Icon(activity,"close","Cerrar",dialog::dismiss);
        header.addView(close,new LinearLayout.LayoutParams(dp(activity,42),dp(activity,42)));
        panel.addView(header,new LinearLayout.LayoutParams(-1,-2));
        View divider=new View(activity);
        divider.setBackgroundColor(0xff303033);
        var dividerParams=new LinearLayout.LayoutParams(-1,dp(activity,1));
        dividerParams.topMargin=dp(activity,10);
        dividerParams.bottomMargin=dp(activity,7);
        panel.addView(divider,dividerParams);

        ListView list=new ListView(activity);
        list.setDivider(null);
        list.setVerticalScrollBarEnabled(false);
        list.setClipToPadding(false);
        list.setPadding(dp(activity,2),dp(activity,2),dp(activity,2),dp(activity,2));
        var selector=new StateListDrawable();
        var focus=PlayerControls.shape(activity,0xff303034,13);
        focus.setStroke(dp(activity,1),0xfff0f0f2);
        var pressed=PlayerControls.shape(activity,0xff48484d,13);
        pressed.setStroke(dp(activity,1),0xfff0f0f2);
        selector.addState(new int[]{android.R.attr.state_pressed},pressed);
        selector.addState(new int[]{android.R.attr.state_focused},focus);
        selector.addState(new int[0],PlayerControls.shape(activity,Color.TRANSPARENT,13));
        list.setSelector(selector);
        list.setAdapter(new Rows(activity,options));
        list.setOnItemClickListener((parent,row,position,id)->{
            Runnable action=options.get(position).action();
            if(action!=null){dialog.dismiss();action.run();}
        });
        panel.addView(list,new LinearLayout.LayoutParams(-1,0,1));
        dialog.setContentView(panel);
        Window window=dialog.getWindow();
        if(window==null)return dialog;
        window.setBackgroundDrawableResource(android.R.color.transparent);
        window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        window.setDimAmount(.36f);
        window.setWindowAnimations(0);
        window.getDecorView().setSystemUiVisibility(activity.getWindow().getDecorView().getSystemUiVisibility());
        dialog.show();
        View viewport=activity.findViewById(android.R.id.content);
        var metrics=activity.getResources().getDisplayMetrics();
        int width=viewport.getWidth()>0?viewport.getWidth():metrics.widthPixels;
        int height=viewport.getHeight()>0?viewport.getHeight():metrics.heightPixels;
        window.setGravity(Gravity.END|Gravity.CENTER_VERTICAL);
        var attributes=window.getAttributes();
        attributes.x=dp(activity,24);
        window.setAttributes(attributes);
        int panelHeight=dp(activity,98);
        for(var choice:options){
            panelHeight+=dp(activity,(choice.detail().isBlank()?55:82)+(choice.progress()>=0?8:0));
        }
        window.setLayout(Math.min(dp(activity,440),Math.round(width*.68f)),
            Math.min(Math.round(height*.84f),Math.max(dp(activity,150),panelHeight)));
        if(android.os.Build.VERSION.SDK_INT>=30&&window.getInsetsController()!=null)
            window.getInsetsController().hide(WindowInsets.Type.systemBars());
        int selection=-1;
        for(int i=0;i<options.size();i++){
            if(options.get(i).action()==null)continue;
            if(selection<0)selection=i;
            if(options.get(i).selected()){selection=i;break;}
        }
        if(selection>=0){
            list.requestFocus();
            list.setSelection(selection);
        }else{
            close.requestFocus();
        }
        if(android.animation.ValueAnimator.areAnimatorsEnabled()){
            panel.setAlpha(0);
            panel.setTranslationX(dp(activity,12));
            panel.animate().alpha(1).translationX(0).setDuration(150)
                .setInterpolator(new android.view.animation.DecelerateInterpolator()).start();
        }
        return dialog;
    }

    private static int dp(Activity activity,int value){return PlayerControls.dp(activity,value);}

    private static String headingIcon(String title){
        if(title.startsWith("Audio"))return "tracks";
        if(title.startsWith("Subtítulos"))return "subtitles";
        if(title.startsWith("Temporada")||title.startsWith("Episodios"))return "episodes";
        if(title.startsWith("Pantalla")||title.startsWith("Calidad"))return "expand";
        if(title.startsWith("Conexión")||title.startsWith("Información"))return "network";
        if(title.startsWith("Velocidad"))return "speed";
        return "options";
    }

    private static final class Rows extends BaseAdapter {
        private final Activity activity;
        private final List<PlayerControls.Choice> choices;
        Rows(Activity activity,List<PlayerControls.Choice> choices){this.activity=activity;this.choices=choices;}
        @Override public int getCount(){return choices.size();}
        @Override public PlayerControls.Choice getItem(int index){return choices.get(index);}
        @Override public long getItemId(int index){return index;}
        @Override public boolean areAllItemsEnabled(){return false;}
        @Override public boolean isEnabled(int index){return getItem(index).action()!=null;}

        @Override public View getView(int index,View recycled,ViewGroup parent){
            Row row=recycled instanceof Row entry?entry:new Row(activity);
            var choice=getItem(index);
            row.title.setText(choice.text());
            row.detail.setText(choice.detail());
            row.detail.setVisibility(choice.detail().isBlank()?View.GONE:View.VISIBLE);
            row.check.setVisibility(choice.selected()?View.VISIBLE:View.INVISIBLE);
            row.progress.setVisibility(choice.progress()<0?View.GONE:View.VISIBLE);
            row.progress.setProgress((int)(choice.progress()*1000));
            return row;
        }
    }

    private static final class Row extends LinearLayout {
        private final TextView title,detail;
        private final ImageView check;
        private final TvTimeline progress;
        Row(Activity activity){
            super(activity);
            setGravity(Gravity.CENTER_VERTICAL);
            setMinimumHeight(dp(activity,55));
            setPadding(dp(activity,12),dp(activity,8),dp(activity,10),dp(activity,8));
            var text=new LinearLayout(activity);
            text.setOrientation(VERTICAL);
            title=PlayerControls.label(activity,"",17,true);
            title.setMaxLines(2);
            title.setEllipsize(android.text.TextUtils.TruncateAt.END);
            detail=PlayerControls.label(activity,"",14,false);
            detail.setTextColor(0xffbcbcc1);
            detail.setMaxLines(2);
            detail.setEllipsize(android.text.TextUtils.TruncateAt.END);
            text.addView(title);
            text.addView(detail);
            progress=new TvTimeline(activity,3);
            progress.setMax(1000);
            progress.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            var progressSize=new LayoutParams(-1,dp(activity,6));
            progressSize.topMargin=dp(activity,3);
            text.addView(progress,progressSize);
            addView(text,new LayoutParams(0,-2,1));
            check=new ImageView(activity);
            check.setImageDrawable(new PlayerControls.Symbol(activity,"check"));
            check.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
            check.setContentDescription("En uso");
            addView(check,new LayoutParams(dp(activity,28),dp(activity,24)));
        }
    }
}
