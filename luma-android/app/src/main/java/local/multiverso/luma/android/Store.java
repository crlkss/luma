package local.multiverso.luma.android;

import android.content.ContentValues;
import android.content.Context;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import org.json.JSONArray;
import org.json.JSONObject;

final class Store extends SQLiteOpenHelper {
    Store(Context context) { super(context,"luma.db",null,1); }
    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE records (bucket TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(bucket,id))");
        db.execSQL("CREATE TABLE cache (id TEXT PRIMARY KEY, value TEXT NOT NULL, expires INTEGER NOT NULL)");
        db.execSQL("CREATE INDEX cache_expiration ON cache(expires)");
        db.execSQL("CREATE TABLE outbox (bucket TEXT NOT NULL, id TEXT NOT NULL, value TEXT, authored INTEGER NOT NULL, PRIMARY KEY(bucket,id))");
    }
    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        throw new IllegalStateException("Versión de biblioteca incompatible");
    }

    JSONObject get(String bucket,String key) {
        try (var cursor = getReadableDatabase().rawQuery("SELECT value FROM records WHERE bucket=? AND id=?",new String[]{bucket,key})) {
            return cursor.moveToFirst() ? new JSONObject(cursor.getString(0)) : null;
        } catch (Exception ignored) { return null; }
    }

    JSONArray list(String bucket) {
        JSONArray rows = new JSONArray();
        try (var cursor=getReadableDatabase().rawQuery("SELECT value FROM records WHERE bucket=? ORDER BY updated DESC",
                new String[]{bucket})) {
            while (cursor.moveToNext()) {
                try { rows.put(new JSONObject(cursor.getString(0))); } catch (org.json.JSONException ignored) {}
            }
        }
        return rows;
    }

    void put(String bucket,String key,JSONObject value) { put(bucket,key,value,false); }

    void put(String bucket,String key,JSONObject value,boolean upload) {
        SQLiteDatabase database = getWritableDatabase();
        long now = System.currentTimeMillis();
        database.beginTransaction();
        try {
            write(database,bucket,key,value == null ? null : value.toString(),now);
            if (upload) {
                ContentValues row = new ContentValues();
                row.put("bucket",bucket);
                row.put("id",key);
                row.put("value",value == null ? null : value.toString());
                row.put("authored",now);
                database.insertWithOnConflict("outbox",null,row,SQLiteDatabase.CONFLICT_REPLACE);
            }
            database.setTransactionSuccessful();
        } finally { database.endTransaction(); }
    }

    private void write(SQLiteDatabase db,String bucket,String key,String json,long now) {
        if(json==null) {
            db.delete("records","bucket=? AND id=?",new String[]{bucket,key});
            return;
        }
        ContentValues row = new ContentValues();
        row.put("bucket",bucket);
        row.put("id",key);
        row.put("value",json);
        row.put("updated",now);
        db.insertWithOnConflict("records",null,row,SQLiteDatabase.CONFLICT_REPLACE);
    }

    String cached(String key,boolean stale) {
        try (var cursor=getReadableDatabase().rawQuery("SELECT value,expires FROM cache WHERE id=?",new String[]{key})) {
            return cursor.moveToFirst() && (stale || cursor.getLong(1)>System.currentTimeMillis()) ? cursor.getString(0) : null;
        }
    }

    void cache(String key,String value,long ttl) {
        ContentValues row=new ContentValues();
        row.put("id",key);
        row.put("value",value);
        row.put("expires",System.currentTimeMillis()+ttl);
        var db=getWritableDatabase();
        db.insertWithOnConflict("cache",null,row,SQLiteDatabase.CONFLICT_REPLACE);
        db.execSQL("DELETE FROM cache WHERE id IN (SELECT id FROM cache WHERE expires < ? ORDER BY expires LIMIT 32)",
            new Object[]{System.currentTimeMillis()-7L*86400000});
        db.execSQL("DELETE FROM cache WHERE id IN (SELECT id FROM cache ORDER BY expires DESC LIMIT -1 OFFSET 250)");
    }

    JSONArray changes(String profile) throws Exception {
        JSONArray changes = new JSONArray();
        try(var cursor=getReadableDatabase().rawQuery(
                "SELECT bucket,id,value,authored FROM outbox WHERE bucket IN (?,?,?) ORDER BY authored LIMIT 60",
                new String[]{"progress:"+profile,"watchnotes:"+profile,"watchlist:"+profile})) {
            while(cursor.moveToNext()) {
                String bucket=cursor.getString(0);
                changes.put(new JSONObject().put("kind",bucket.substring(0,bucket.indexOf(':'))).put("id",cursor.getString(1))
                    .put("data",cursor.isNull(2)?JSONObject.NULL:cursor.getString(2)).put("authoredAt",cursor.getLong(3)));
            }
        }
        return changes;
    }

    void apply(String profile,JSONArray sent,JSONArray remote) throws Exception {
        var db=getWritableDatabase();
        db.beginTransaction();
        try {
            for(int i=0;i<sent.length();i++) {
                JSONObject item=sent.getJSONObject(i);
                db.delete("outbox","bucket=? AND id=? AND authored=?",new String[]{
                    item.getString("kind")+":"+profile,item.getString("id"),item.getString("authoredAt")});
            }
            for(int i=0;i<remote.length();i++) {
                JSONObject item=remote.getJSONObject(i);
                String kind=item.getString("kind");
                if(!java.util.Set.of("progress","watchlist","watchnotes").contains(kind)) continue;
                String bucket=kind+":"+profile,key=item.getString("id");
                try(var pending=db.rawQuery("SELECT 1 FROM outbox WHERE bucket=? AND id=?",new String[]{bucket,key})) {
                    if(pending.moveToFirst()) continue;
                }
                write(db,bucket,key,item.isNull("data")?null:item.getString("data"),System.currentTimeMillis());
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
    }
}
