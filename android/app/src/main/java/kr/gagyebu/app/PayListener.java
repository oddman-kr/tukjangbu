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

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 카드 결제 알림 → 툭장부 기록 대기열
 * - 카드사·은행·간편결제 앱과 문자 앱의 알림 중 "승인/결제 + 금액(원)"이 있는 것만 이 폰 안에 잠깐 담아 둬요.
 * - 내용 해석(가맹점·금액)과 저장은 앱 화면(웹)이 해요. 다른 알림은 읽어도 저장하지 않아요.
 * - 사용자가 설정에서 '알림 접근'을 허용하고, 툭장부 설정에서 켰을 때만 동작해요.
 */
public class PayListener extends NotificationListenerService {
    static final String PREF = "tuk_pay", KEY_Q = "queue", KEY_ON = "on", KEY_DEV = "dev", CHANNEL = "tuk_pay";
    static final String INGEST = "https://tognnsgghtmnwfwksegp.supabase.co/functions/v1/pay-ingest";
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
            final Context app = getApplicationContext(); final JSONObject item = o; final int left = keep.length();
            String dev = sp.getString(KEY_DEV, "");
            if (dev.length() == 48) new Thread(() -> sendNow(app, item, dev, left)).start(); else notifyUser(this, left);
        } catch (Exception ignored) { }
    }

    /* ---- 앱을 열지 않아도 바로 기록: 금액·가맹점·카드만 서버로 ---- */
    static void sendNow(Context ctx, JSONObject n, String dev, int left) {
        try {
            JSONObject p = parse(n.optString("title"), n.optString("text"));
            if (p == null) { ack(ctx, n.optString("id")); return; }
            p.put("id", n.optString("id")); p.put("at", n.optLong("at"));
            JSONObject body = new JSONObject(); body.put("key", dev); body.put("items", new JSONArray().put(p));
            HttpURLConnection c = (HttpURLConnection) new URL(INGEST).openConnection();
            c.setRequestMethod("POST"); c.setConnectTimeout(10000); c.setReadTimeout(15000); c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            try (OutputStream os = c.getOutputStream()) { os.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
            int code = c.getResponseCode();
            String res = AlertWorker.read(code < 400 ? c.getInputStream() : c.getErrorStream());
            JSONObject r = new JSONObject(res);
            JSONArray saved = r.optJSONArray("saved");
            if (code < 400 && saved != null && saved.length() > 0) {
                ack(ctx, n.optString("id"));
                JSONObject sv = saved.getJSONObject(0);
                if (!sv.optBoolean("dup")) notifySaved(ctx, p.optString("merchant"), p.optLong("amount"), sv.optString("category"));
            } else if (code == 401) {
                ctx.getSharedPreferences(PREF, MODE_PRIVATE).edit().remove(KEY_DEV).apply(); notifyUser(ctx, left);
            } else notifyUser(ctx, left);
        } catch (Exception e) { notifyUser(ctx, left); }
    }
    static final Pattern NUM = Pattern.compile("([0-9][0-9,]{2,})\\s*원");
    static final String[][] CARDS = {{"KB국민","KB국민카드"},{"국민카드","KB국민카드"},{"신한","신한카드"},{"현대","현대카드"},{"삼성","삼성카드"},{"롯데","롯데카드"},{"하나","하나카드"},{"우리","우리카드"},{"NH","NH농협카드"},{"농협","NH농협카드"},{"BC","BC카드"},{"비씨","BC카드"},{"IBK","IBK기업은행"},{"카카오뱅크","카카오뱅크"},{"카카오페이","카카오페이"},{"토스","토스"},{"네이버페이","네이버페이"},{"삼성페이","삼성페이"},{"씨티","씨티카드"}};
    /** 결제 알림 → {amount, merchant, card} (웹의 parsePay와 같은 규칙) */
    static JSONObject parse(String title, String text) throws Exception {
        String all = title + "\n" + text;
        if (all.matches("(?s).*(취소|거절|인증번호|미승인|한도초과).*")) return null;
        long amount = 0;
        for (String line : all.split("\n|(?=누적)|(?=잔액)")) {
            if (line.matches("(?s).*(누적|잔액|한도|포인트|적립|캐시백).*")) continue;
            Matcher m = NUM.matcher(line); if (m.find()) { amount = Long.parseLong(m.group(1).replace(",", "")); break; }
        }
        if (amount <= 0 || amount > 50000000L) return null;
        String card = ""; for (String[] c : CARDS) if (all.contains(c[0])) { card = c[1]; break; }
        String body = all.replaceAll("\\[[^\\]]*\\]|\\([^)]*\\)", " ").split("누적|잔액")[0]
            .replaceAll("[0-9][0-9,]*\\s*원", " ").replaceAll("\\d{1,2}/\\d{1,2}|\\d{1,2}:\\d{2}|\\d{2,4}[.\\-]\\d{1,2}[.\\-]\\d{1,2}", " ")
            .replaceAll("\\S*\\*\\S*|[가-힣]{1,4}님", " ")
            .replaceAll("(KB국민|국민|신한|현대|삼성|롯데|하나|우리|NH농협|농협|BC|비씨|IBK|씨티|카카오뱅크|카카오페이|토스뱅크|토스|네이버페이|삼성페이|KB|NH)\\s*(체크|신용)?\\s*(카드)?|\\d{4}\\*{0,4}", " ")
            .replaceAll("승인|결제|사용|완료|일시불|할부|\\d+개월|체크|신용|카드|해외|국내|출금|이용|안내|알림|금액|가맹점|내역", " ").replaceAll("\\s+", " ").trim();
        StringBuilder mer = new StringBuilder(); int k = 0;
        for (String w : body.split(" ")) { if (w.isEmpty() || (w.length() < 2 && !w.matches(".*[가-힣].*"))) continue; if (k++ >= 3) break; if (mer.length() > 0) mer.append(' '); mer.append(w); }
        String merchant = mer.length() > 0 ? mer.toString() : "카드 결제"; if (merchant.length() > 30) merchant = merchant.substring(0, 30);
        JSONObject o = new JSONObject(); o.put("amount", amount); o.put("merchant", merchant); o.put("card", card);
        return o;
    }
    static void notifySaved(Context ctx, String merchant, long amount, String cat) {
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, "카드 결제 기록", NotificationManager.IMPORTANCE_DEFAULT);
                ctx.getSystemService(NotificationManager.class).createNotificationChannel(ch);
            }
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("gagyebu://pay"), ctx, MainActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pi = PendingIntent.getActivity(ctx, 7302, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            String won = String.format(java.util.Locale.KOREA, "%,d원", amount);
            NotificationCompat.Builder nb = new NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat).setColor(0xFF3366E6).setContentTitle("💳 툭장부에 기록했어요")
                .setContentText(merchant + " " + won + (cat == null || cat.isEmpty() ? "" : " · " + cat)).setContentIntent(pi).setAutoCancel(true);
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            nm.notify((int) (System.currentTimeMillis() % 100000) + 7400, nb.build());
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
