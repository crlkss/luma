package local.multiverso.luma.android;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.Dialog;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.*;
import android.graphics.drawable.*;
import android.view.*;
import android.widget.*;
import androidx.core.graphics.PathParser;
import java.util.List;

/** Luma's native player styling, shared by the controls and selection panels. */
final class PlayerControls {
    private PlayerControls() {}

    static int dp(Context context, float value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }

    static GradientDrawable shape(Context context, int color, int radius) {
        GradientDrawable background = new GradientDrawable();
        background.setColor(color);
        background.setCornerRadius(dp(context, radius));
        return background;
    }

    static void pressable(View view, int color, int radius) {
        Context context = view.getContext();
        Drawable background=shape(context,color,radius);
        if(context instanceof Activity activity&&activity.getIntent().getBooleanExtra("television",false)){
            view.setFocusable(true);
            boolean light=Color.alpha(color)>200&&Color.red(color)>210;
            var focused=shape(context,light?color:0xd94c4c4c,radius);
            focused.setStroke(dp(context,2),light?0xff404040:Color.WHITE);
            var states=new StateListDrawable();
            states.addState(new int[]{android.R.attr.state_focused},focused);
            states.addState(new int[0],background);
            background=states;
        }
        view.setBackground(new RippleDrawable(ColorStateList.valueOf(0x38ffffff),
            background, shape(context, Color.WHITE, radius)));
        if(ValueAnimator.areAnimatorsEnabled()){
            var states=new android.animation.StateListAnimator();
            states.addState(new int[]{android.R.attr.state_pressed},pressScale(.92f,65));
            states.addState(new int[0],pressScale(1f,150));
            view.setStateListAnimator(states);
        }
        view.setOnTouchListener((target,event)->{
            if(event.getActionMasked()==MotionEvent.ACTION_DOWN&&target.isEnabled())
                target.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
            return false;
        });
    }

    private static android.animation.Animator pressScale(float size,long duration){
        var animation=android.animation.ObjectAnimator.ofPropertyValuesHolder((View)null,
            android.animation.PropertyValuesHolder.ofFloat(View.SCALE_X,size),
            android.animation.PropertyValuesHolder.ofFloat(View.SCALE_Y,size));
        animation.setDuration(duration);
        return animation;
    }

    static TextView label(Context context, String text, int size, boolean bold) {
        TextView view = new TextView(context);
        view.setText(text);
        view.setTextColor(Color.WHITE);
        view.setTextSize(size);
        if (bold) view.setTypeface(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD);
        return view;
    }

    static void leadingIcon(TextView button,String name,int size){
        var icon=new Symbol(name);
        int edge=dp(button.getContext(),size);
        icon.setBounds(0,0,edge,edge);
        button.setCompoundDrawablesRelative(icon,null,null,null);
        button.setCompoundDrawablePadding(dp(button.getContext(),8));
    }

    static TextView pill(Context context, String text, Runnable action) {
        boolean television=context instanceof Activity activity&&activity.getIntent().getBooleanExtra("television",false);
        TextView button = label(context, text, television?19:14, true);
        button.setGravity(Gravity.CENTER);
        int inset=dp(context,television?22:16);
        button.setPadding(inset, 0, inset, 0);
        button.setMinHeight(dp(context, television?56:44));
        pressable(button, television?0xf02b2b2d:0xe6333333, television?16:12);
        button.setOnClickListener(view -> action.run());
        return button;
    }

    @android.annotation.SuppressLint("AppCompatCustomView") // PlayerActivity uses the platform Material theme.
    static final class Icon extends ImageButton {
        private final Paint unreadPaint=new Paint(Paint.ANTI_ALIAS_FLAG);
        private final android.animation.ValueAnimator badgeMotion=android.animation.ValueAnimator.ofFloat(.62f,1f);
        private int unread;
        private float badgeScale=1;
        Icon(Context context, String icon, String label, Runnable action) {
            super(context);
            setPadding(dp(context, 12), dp(context, 12), dp(context, 12), dp(context, 12));
            setScaleType(ImageView.ScaleType.FIT_CENTER);
            pressable(this, Color.TRANSPARENT, 24);
            update(icon, label);
            setOnClickListener(view -> action.run());
            badgeMotion.setDuration(200);
            badgeMotion.addUpdateListener(animation->{badgeScale=(float)animation.getAnimatedValue();invalidate();});
        }

        void update(String name, String label) {
            setContentDescription(label);
            setImageDrawable(new Symbol(name));
        }
        void setUnread(int count){
            if(unread==count)return;
            unread=count;
            badgeMotion.cancel();
            badgeScale=1;
            if(count>0)badgeMotion.start();
            invalidate();
        }
        @Override protected void onDraw(Canvas canvas){
            super.onDraw(canvas);
            if(unread<=0)return;
            float radius=dp(getContext(),8), x=getWidth()-radius-dp(getContext(),2), y=radius+dp(getContext(),2);
            canvas.save();
            canvas.scale(badgeScale,badgeScale,x,y);
            unreadPaint.setColor(0xffbc252e);
            canvas.drawCircle(x,y,radius,unreadPaint);
            unreadPaint.setColor(Color.WHITE);
            unreadPaint.setTextSize(dp(getContext(),unread>9?8:10));
            unreadPaint.setTextAlign(Paint.Align.CENTER);
            canvas.drawText(unread>99?"99+":Integer.toString(unread),x,y-(unreadPaint.ascent()+unreadPaint.descent())/2,unreadPaint);
            canvas.restore();
        }
    }

    private static final class Symbol extends Drawable {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path path;
        private final boolean filled;

        Symbol(String icon) {
            filled = icon.equals("play") || icon.equals("pause");
            path = PathParser.createPathFromPathData(switch (icon) {
                case "back" -> "M19 12H5 M5 12l6-6 M5 12l6 6";
                case "close" -> "M6 6l12 12 M6 18L18 6";
                case "check" -> "M5 12l4 4L19 6";
                case "play" -> "M8 5 Q7 4 7 6V18Q7 20 9 19L19 13Q21 12 19 11Z";
                case "pause" -> "M7 5h3q1 0 1 1v12q0 1-1 1H7q-1 0-1-1V6q0-1 1-1Z M14 5h3q1 0 1 1v12q0 1-1 1h-3q-1 0-1-1V6q0-1 1-1Z";
                case "rewind" -> "M5 9a8 8 0 1 1-1 5 M5 4v5h5 M12 10v6";
                case "forward" -> "M19 9a8 8 0 1 0 1 5 M19 4v5h-5 M12 10v6";
                case "audio" -> "M3 9h4l5-4v14l-5-4H3Z M16 9q3 3 0 6 M19 6q6 6 0 12";
                case "tracks" -> "M2 10v4 M6 6v12 M10 3v18 M14 8v8 M18 5v14 M22 10v4";
                case "network" -> "M2 12h4l3-8 5 16 3-8h5";
                case "chat" -> "M5 4h14q2 0 2 2v10q0 2-2 2h-8l-5 3v-3H5q-2 0-2-2V6q0-2 2-2Z M7 9h10 M7 13h6";
                case "speed" -> "M4 18a9 9 0 1 1 16 0 M12 14l5-5 M12 14h.01";
                case "expand" -> "M9 4H4v5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5";
                case "muted" -> "M3 9h4l5-4v14l-5-4H3Z M16 10l5 5 M21 10l-5 5";
                case "subtitles" -> "M5 5h14q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V7q0-2 2-2Z M6.5 10h4m3 0h4m-11 4h4m3 0h4";
                case "episodes" -> "M4 6h16 M4 12h9 M4 18h9 M16 12l5 3-5 3Z";
                case "options" -> "M4 6h6m4 0h6M4 12h11m4 0h1M4 18h2m4 0h10M10 4v4m5 2v4m-5 2v4";
                case "pip" -> "M20 10V6q0-1-1-1H5q-1 0-1 1v12q0 1 1 1h6 M14 11h7q1 0 1 1v6q0 1-1 1h-7q-1 0-1-1v-6q0-1 1-1Z";
                case "lock" -> "M8 10V7a4 4 0 0 1 8 0v3 M7 10h10q2 0 2 2v7q0 2-2 2H7q-2 0-2-2v-7q0-2 2-2Z M12 14v3";
                default -> "M5 12h0.01 M12 12h0.01 M19 12h0.01";
            });
        }

        @Override public void draw(Canvas canvas) {
            Rect bounds = getBounds();
            canvas.save();
            canvas.translate(bounds.left, bounds.top);
            canvas.scale(bounds.width() / 24f, bounds.height() / 24f);
            paint.setColor(ink);
            paint.setStyle(filled ? Paint.Style.FILL : Paint.Style.STROKE);
            paint.setStrokeWidth(1.8f);
            paint.setStrokeJoin(Paint.Join.ROUND);
            paint.setStrokeCap(Paint.Cap.ROUND);
            canvas.drawPath(path, paint);
            canvas.restore();
        }

        @Override public int getIntrinsicWidth() { return 24; }
        private int ink=Color.WHITE;
        @Override public int getIntrinsicHeight() { return 24; }
        @Override public void setAlpha(int alpha) {}
        @Override public void setColorFilter(ColorFilter filter) {}
        @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
    }

    record Choice(String text, String detail, boolean selected, Runnable action, double progress) {
        Choice(String text,boolean selected,Runnable action){this(text,"",selected,action,-1);}
        Choice(String text,String detail,boolean selected,Runnable action){this(text,detail,selected,action,-1);}
        static Choice info(String text){return new Choice(text,false,null);}
    }

    static Dialog menu(Activity activity, String title, List<Choice> options, View anchor, boolean top) {
        boolean television=activity.getIntent().getBooleanExtra("television",false);
        if(television)return TvPlayerPanel.show(activity,title,options);
        Dialog dialog = new Dialog(activity);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        LinearLayout panel = new LinearLayout(activity);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(activity, 7), dp(activity, 6), dp(activity, 7), dp(activity, 7));
        GradientDrawable background = shape(activity, 0xf418181a, 18);
        background.setStroke(dp(activity, 1), 0x30ffffff);
        panel.setBackground(background);

        LinearLayout header = new LinearLayout(activity);
        header.setGravity(Gravity.CENTER_VERTICAL);
        TextView heading = label(activity, title, television?18:16, true);
        androidx.core.view.ViewCompat.setAccessibilityHeading(heading,true);
        heading.setPadding(dp(activity, 9), 0, 0, 0);
        header.addView(heading, new LinearLayout.LayoutParams(0, -2, 1));
        var close=new Icon(activity, "close", "Cerrar", dialog::dismiss);
        header.addView(close,
            new LinearLayout.LayoutParams(dp(activity, 46), dp(activity, 46)));
        panel.addView(header, new LinearLayout.LayoutParams(-1, -2));
        View divider=new View(activity);
        divider.setBackgroundColor(0x22ffffff);
        LinearLayout.LayoutParams dividerParams=new LinearLayout.LayoutParams(-1,dp(activity,1));
        dividerParams.setMargins(dp(activity,8),0,dp(activity,8),dp(activity,5));
        panel.addView(divider,dividerParams);

        ScrollView scroll = new ScrollView(activity);
        scroll.setVerticalScrollBarEnabled(false);
        LinearLayout rows = new LinearLayout(activity);
        rows.setOrientation(LinearLayout.VERTICAL);
        View selected = null;
        View firstAction = null;
        for (Choice option : options) {
            LinearLayout row=new LinearLayout(activity);
            row.setPadding(dp(activity, 12), dp(activity, 8), dp(activity, 12), dp(activity, 8));
            row.setMinimumHeight(dp(activity, television?51:46));
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setSelected(option.selected());
            LinearLayout copy=new LinearLayout(activity);
            copy.setOrientation(LinearLayout.VERTICAL);
            TextView titleView=label(activity,option.text(),television?16:14,option.selected()||!option.detail().isBlank());
            titleView.setTextColor(option.selected()?0xff121212:0xffededee);
            copy.addView(titleView);
            if(!option.detail().isBlank()){
                TextView detail=label(activity,option.detail(),television?13:12,false);
                detail.setTextColor(option.selected()?0xff424247:0xffb4b4bb);
                detail.setMaxLines(4);
                detail.setEllipsize(android.text.TextUtils.TruncateAt.END);
                copy.addView(detail);
            }
            if(option.progress()>=0){
                ProgressBar progress=new ProgressBar(activity,null,android.R.attr.progressBarStyleHorizontal);
                progress.setMax(1000);
                progress.setProgress((int)(option.progress()*1000));
                progress.setProgressTintList(ColorStateList.valueOf(option.selected()?0xff222223:Color.WHITE));
                progress.setProgressBackgroundTintList(ColorStateList.valueOf(option.selected()?0xffc9c9ca:0xff404043));
                progress.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
                var progressParams=new LinearLayout.LayoutParams(-1,dp(activity,3));
                progressParams.topMargin=dp(activity,5);
                copy.addView(progress,progressParams);
                if(option.progress()>0)row.setContentDescription(option.text()+", "+Math.round(100*option.progress())+" por ciento visto");
            }
            row.addView(copy,new LinearLayout.LayoutParams(0,-2,1));
            if (option.selected()) {
                ImageView check=new ImageView(activity);
                Symbol glyph=new Symbol("check");
                glyph.ink=0xff151515;
                check.setImageDrawable(glyph);
                check.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
                var checkParams=new LinearLayout.LayoutParams(dp(activity,19),dp(activity,19));
                checkParams.leftMargin=dp(activity,8);
                row.addView(check,checkParams);
                selected = row;
            }
            if(option.action()!=null){
                if(firstAction==null)firstAction=row;
                pressable(row, option.selected() ? 0xfff2f2f2 : Color.TRANSPARENT, 10);
                row.setOnClickListener(view -> {
                    dialog.dismiss();
                    option.action().run();
                });
            }
            rows.addView(row, new LinearLayout.LayoutParams(-1, -2));
        }
        scroll.addView(rows);
        View content = activity.findViewById(android.R.id.content);
        int availableHeight = content.getHeight();
        int gap = anchor.getHeight() + dp(activity, 12);
        int maxPanel = Math.min(Math.round(availableHeight * .72f), availableHeight - gap - dp(activity, 12));
        int scrollHeight = Math.max(dp(activity, 86), maxPanel - dp(activity, 68));
        scroll.setLayoutParams(new LinearLayout.LayoutParams(-1,-2));
        int width=Math.max(dp(activity,120),Math.min(dp(activity,television?460:410),content.getWidth()-dp(activity,28)));
        rows.measure(View.MeasureSpec.makeMeasureSpec(width-dp(activity,14),View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(0,View.MeasureSpec.UNSPECIFIED));
        panel.addView(scroll,new LinearLayout.LayoutParams(-1,Math.min(scrollHeight,rows.getMeasuredHeight())));
        dialog.setContentView(panel);
        Window window = dialog.getWindow();
        if (window == null) return dialog;
        window.setBackgroundDrawableResource(android.R.color.transparent);
        window.addFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        window.setDimAmount(.19f);
        window.getDecorView().setSystemUiVisibility(activity.getWindow().getDecorView().getSystemUiVisibility());
        if (android.os.Build.VERSION.SDK_INT >= 30 && window.getInsetsController() != null)
            window.getInsetsController().hide(WindowInsets.Type.systemBars());
        dialog.show();
        window.clearFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE);
        window.setLayout(width,-2);
        boolean wide = content.getWidth() >= dp(activity, 615);
        window.setGravity((top ? Gravity.TOP : Gravity.BOTTOM) | (wide ? Gravity.RIGHT : Gravity.CENTER_HORIZONTAL));
        WindowManager.LayoutParams attributes = window.getAttributes();
        attributes.x = dp(activity, 12);
        attributes.y = gap;
        window.setAttributes(attributes);
        if (selected != null) {
            View active = selected;
            scroll.post(() -> {
                if (active.getBottom() > scroll.getHeight()) scroll.scrollTo(0, active.getTop() - scroll.getHeight() / 3);
            });
        }
        if(television){
            View initial=selected!=null&&selected.isFocusable()?selected:firstAction!=null?firstAction:close;
            scroll.post(initial::requestFocus);
        }
        if (ValueAnimator.areAnimatorsEnabled()) {
            panel.setAlpha(0);
            panel.setScaleX(.97f);panel.setScaleY(.97f);
            panel.setTranslationY(dp(activity, top?-8:10));
            panel.animate().alpha(1).translationY(0).scaleX(1).scaleY(1)
                .setInterpolator(new android.view.animation.PathInterpolator(.22f,.8f,.25f,1f)).setDuration(200).start();
        }
        return dialog;
    }
}
