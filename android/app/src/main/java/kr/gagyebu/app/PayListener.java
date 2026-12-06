package kr.gagyebu.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.regex.Pattern;

/**
 * 카드 결제 알림 → 툭장부 기록 대기열
 * - 카드사·은행·간편결제 앱과 문자 앱의 알림 중 "승인/결제 + 금액(원)"이 있는 것만 이 폰 안에 잠깐 담아 둬요.
 * - 내용 해석(가맹점·금액)과 저장은 앱 화면(웹)이 해요. 다른 알림은 읽어도 저장하지 않아요.
 * - 사용자가 설정에서 '알림 접근'을 허용하고, 툭장부 설정에서 켰을 때만 동작해요.
 */
public class PayListener extends NotificationListenerService {
    static final String PREF = "tuk_pay", KEY_Q = "queue", KEY_ON = "on", CHANNEL = "tuk_pay";
    static final Pattern MONEY = Pattern.compile("[0-9][0-9,]{2,}\\s*원");
    static final Pattern PAYWORD = Pattern.compile("승인|결제|사용|출금|이용");
    static final String[] PKGS = {
        "com.kbcard.cxh.appcard", "com.kbcard.kbkookmincard", "com.kbstar.kbbank", "com.kbstar.liivbank",
        "com.shcard.smartpay", "com.shinhancard.smartshinhan", "com.shinhan.sbanking",
        "com.hyundaicard.appcard", "com.samsungcard.app", "kr.co.samsungcard.mpocket", "com.lcacApp", "com.lottemembers.android",
        "com.hanaskcard.paycla", "com.hanaskcard.rocomo.potal", "com.kebhana.hanapush", "com.wooricard.smartapp", "com.wooricard.wpay", "com.wooribank.smart.npib",
        "nh.smart.nhallonepay", "nh.smart.card", "com.nh.cashcardapp", "com.ibk.android.ionebank", "com.bccard.bcpaybooc", "com.kakaobank.channel",
        "com.kakaopay.app", "com.kakao.talk", "viva.republica.toss", "com.nhn.android.search", "com.samsung.android.spay", "com.citi.citimobile",
        "com.samsung.android.messaging", "com.google.android.apps.messaging", "com.android.mms", "com.lge.message"
    };
    static boolean watched(String p) { for (String k : PKGS) if (k.equals(p)) return true; return false; }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            String pkg = sbn.getPackageName();
            if (pkg == null || pkg.equals(getPackageName()) || !watched(pkg)) return;
            SharedPreferences sp = getSharedPreferences(PREF, MODE_PRIVATE);
            if (!sp.getBoolean(KEY_ON, false)) return;
            Notification n = sbn.getNotification(); if (n == null) return;
            Bundle ex = n.extras; if (ex == null) return;
            CharSequence t = ex.getCharSequence(Notification.EXTRA_TITLE), tx = ex.getCharSequence(Notification.EXTRA_TEXT), big = ex.getCharSequence(Notification.EXTRA_BIG_TEXT);
            String title = t == null ? "" : t.toString(), text = big != null ? big.toString() : (tx == null ? "" : tx.toString());
            String all = title + "\n" + text;
            if (!MONEY.matcher(all).find() || !PAYWORD.matcher(all).find()) return;
            if (all.contains("취소") || all.contains("거절") || all.contains("인증번호")) return;
            String id = Integer.toHexString((pkg + "|" + all).hashCode()) + "-" + (sbn.getPostTime() / 60000);
            JSONArray q = new JSONArray(sp.getString(KEY_Q, "[]"));
            for (int i = 0; i < q.length(); i++) if (id.equals(q.getJSONObject(i).optString("id"))) return; // 같은 알림 두 번
            JSONObject o = new JSONObject();
            o.put("id", id); o.put("at", sbn.getPostTime()); o.put("pkg", pkg); o.put("title", title); o.put("text", text);
            q.put(o);
            JSONArray keep = new JSONArray(); int from = Math.max(0, q.length() - 50); for (int i = from; i < q.length(); i++) keep.put(q.get(i));
            sp.edit().putString(KEY_Q, keep.toString()).apply();
            notifyUser(this, keep.length());
        } catch (Exception ignored) { }
    }

    static void notifyUser(Context ctx, int count) {
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, "카드 결제 기록", NotificationManager.IMPORTANCE_DEFAULT);
                ch.setDescription("카드 결제 알림을 툭장부에 기록할 때");
                ctx.getSystemService(NotificationManager.class).createNotificationChannel(ch);
            }
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("gagyebu://pay"), ctx, MainActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pi = PendingIntent.getActivity(ctx, 7301, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            NotificationCompat.Builder nb = new NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat).setContentTitle("카드 결제를 툭장부에 기록할까요?")
                .setContentText(count > 1 ? "결제 " + count + "건 · 누르면 바로 기록돼요" : "누르면 바로 기록돼요")
                .setContentIntent(pi).setAutoCancel(true).setOnlyAlertOnce(true);
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            nm.notify(7301, nb.build());
        } catch (Exception ignored) { }
    }

    static String take(Context ctx) { return ctx.getSharedPreferences(PREF, MODE_PRIVATE).getString(KEY_Q, "[]"); }
    static void ack(Context ctx, String idsCsv) {
        try {
            SharedPreferences sp = ctx.getSharedPreferences(PREF, MODE_PRIVATE);
            JSONArray q = new JSONArray(sp.getString(KEY_Q, "[]")), keep = new JSONArray();
            String ids = "," + idsCsv + ",";
            for (int i = 0; i < q.length(); i++) { JSONObject o = q.getJSONObject(i); if (!ids.contains("," + o.optString("id") + ",")) keep.put(o); }
            sp.edit().putString(KEY_Q, keep.toString()).apply();
            if (keep.length() == 0) ((NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE)).cancel(7301);
        } catch (Exception ignored) { }
    }
}
