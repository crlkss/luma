package local.multiverso.luma.android;

import android.app.Activity;
import android.app.Dialog;
import android.content.res.ColorStateList;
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
        panel.setPadding(dp(activity,24),dp(activity,22),dp(activity,24),dp(activity,20));
        panel.setBackground(PlayerControls.shape(activity,0xff151517,20));

        TextView heading=PlayerControls.label(activity,title,23,true);
        androidx.core.view.ViewCompat.setAccessibilityHeading(heading,true);
        panel.addView(heading);
        TextView hint=PlayerControls.label(activity,"Atrás para cerrar",13,false);
        hint.setTextColor(0xffaeaeaf);
        hint.setPadding(0,dp(activity,5),0,dp(activity,16));
        panel.addView(hint);

        ListView list=new ListView(activity);
        list.setDivider(null);
        list.setVerticalScrollBarEnabled(false);
        list.setClipToPadding(false);
        list.setPadding(dp(activity,2),dp(activity,2),dp(activity,2),dp(activity,2));
        var selector=new StateListDrawable();
        var focus=PlayerControls.shape(activity,0xff37373b,10);
        focus.setStroke(dp(activity,2),Color.WHITE);
        selector.addState(new int[]{android.R.attr.state_pressed},focus);
        selector.addState(new int[]{android.R.attr.state_focused},focus);
        selector.addState(new int[0],PlayerControls.shape(activity,Color.TRANSPARENT,10));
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
        window.setDimAmount(.40f);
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
        window.setLayout(Math.min(dp(activity,465),Math.round(width*.68f)),Math.round(height*.86f));
        if(android.os.Build.VERSION.SDK_INT>=30&&window.getInsetsController()!=null)
            window.getInsetsController().hide(WindowInsets.Type.systemBars());
        for(int i=0;i<options.size();i++){
            if(options.get(i).selected()&&options.get(i).action()!=null){list.setSelection(i);break;}
        }
        if(!list.requestFocus())panel.setFocusableInTouchMode(true);
        return dialog;
    }

    private static int dp(Activity activity,int value){return PlayerControls.dp(activity,value);}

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
        private final TextView title,detail,check;
        private final ProgressBar progress;
        Row(Activity activity){
            super(activity);
            setGravity(Gravity.CENTER_VERTICAL);
            setMinimumHeight(dp(activity,52));
            setPadding(dp(activity,12),dp(activity,8),dp(activity,10),dp(activity,8));
            var text=new LinearLayout(activity);
            text.setOrientation(VERTICAL);
            title=PlayerControls.label(activity,"",16,true);
            detail=PlayerControls.label(activity,"",13,false);
            detail.setTextColor(0xffbcbcc1);
            detail.setMaxLines(3);
            detail.setEllipsize(android.text.TextUtils.TruncateAt.END);
            text.addView(title);
            text.addView(detail);
            progress=new ProgressBar(activity,null,android.R.attr.progressBarStyleHorizontal);
            progress.setMax(1000);
            progress.setProgressTintList(ColorStateList.valueOf(Color.WHITE));
            text.addView(progress,new LayoutParams(-1,dp(activity,4)));
            addView(text,new LayoutParams(0,-2,1));
            check=PlayerControls.label(activity,"✓",17,true);
            check.setGravity(Gravity.CENTER);
            check.setContentDescription("En uso");
            addView(check,new LayoutParams(dp(activity,30),-2));
        }
    }
}
