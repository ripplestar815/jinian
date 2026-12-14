package com.jinian.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.net.Uri;

import org.json.JSONObject;

import java.io.Closeable;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;

/**
 * 动态照片壁纸的沙箱存储。
 *
 * 安卓没有「动态照片」的系统 API，只能自己从 JPEG 里把追加的短视频拆出来：
 * Google / 三星等厂商的动态照片都是「JPEG + 尾部 MP4」，MP4 以 ftyp box 开头。
 * 拆出来的视频用 MediaMetadataRetriever 验一遍，确认真的能解码才落盘。
 *
 * 文件落在 filesDir/dynamic-bg/ 下，网页侧通过 Capacitor 的本地服务读取。
 */
final class DynamicWallpaperStore {

    private static final String DIR_NAME = "dynamic-bg";
    private static final String[] SLOTS = {"tall", "wide"};
    /** 封面最长边：设置页预览够用，再大只是白占内存 */
    private static final int COVER_MAX_EDGE = 1280;
    private static final int COVER_QUALITY = 85;
    /** 最多试几个 ftyp 候选，避免在元数据里撞到假阳性就放弃 */
    private static final int MAX_CANDIDATES = 4;
    private static final byte[] FTYP = {'f', 't', 'y', 'p'};

    private DynamicWallpaperStore() {
    }

    static File dirOf(Context context) {
        return new File(context.getFilesDir(), DIR_NAME);
    }

    static File videoOf(Context context, String slot) {
        return new File(dirOf(context), slot + ".mp4");
    }

    static File coverOf(Context context, String slot) {
        return new File(dirOf(context), slot + ".jpg");
    }

    private static boolean ready(File file) {
        return file.isFile() && file.length() > 0;
    }

    /** 没有已保存的动态壁纸时返回空串，网页侧按「没设置」处理 */
    static String mediaJson(Context context) {
        try {
            JSONObject result = new JSONObject();
            boolean any = false;
            for (String slot : SLOTS) {
                File video = videoOf(context, slot);
                if (!ready(video)) continue;
                JSONObject item = new JSONObject();
                item.put("videoPath", video.getAbsolutePath());
                File cover = coverOf(context, slot);
                item.put("coverPath", ready(cover) ? cover.getAbsolutePath() : "");
                result.put(slot, item);
                any = true;
            }
            return any ? result.toString() : "";
        } catch (Exception e) {
            return "";
        }
    }

    static void clear(Context context) {
        for (String slot : SLOTS) {
            deleteQuietly(videoOf(context, slot));
            deleteQuietly(coverOf(context, slot));
        }
        // 上一版原型留下的单文件，顺手清掉
        deleteQuietly(new File(dirOf(context), "bg.mp4"));
        deleteQuietly(new File(dirOf(context), "cover.jpg"));
    }

    /**
     * 把选中的动态照片按槽位导出到沙箱。
     * 失败时抛 IOException，由调用方转成给用户看的中文提示。
     */
    static void export(Context context, Uri uri, String slot) throws IOException {
        String target = "wide".equals(slot) ? "wide" : "tall";
        File dir = dirOf(context);
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new IOException("无法创建动态壁纸目录");
        }

        File source = new File(context.getCacheDir(), "dynamic-bg-source.tmp");
        try {
            copyToFile(context, uri, source);
            File video = videoOf(context, target);
            if (!exportVideo(source, video)) {
                throw new IOException("这张照片里没有可用的动态视频，换一张试试");
            }
            // 封面失败不影响播放，网页侧会退回首帧
            writeCover(context, uri, coverOf(context, target));
        } finally {
            deleteQuietly(source);
        }
    }

    /** 逐个候选试拆，能解码才替换掉旧文件；成功返回 true */
    private static boolean exportVideo(File source, File video) throws IOException {
        long[] candidates = findVideoStarts(source, MAX_CANDIDATES);
        if (candidates.length == 0) return false;

        File parent = video.getParentFile();
        if (parent == null) return false;
        File temp = new File(parent, video.getName() + ".tmp");
        for (long start : candidates) {
            deleteQuietly(temp);
            sliceToFile(source, start, temp);
            if (!isPlayable(temp)) continue;
            // 先删旧的再改名：同一目录下的 renameTo 才能覆盖
            deleteQuietly(video);
            if (temp.renameTo(video)) return true;
        }
        deleteQuietly(temp);
        return false;
    }

    /** 扫出文件里所有「看起来像 MP4 开头」的位置，按出现顺序返回 */
    private static long[] findVideoStarts(File file, int max) throws IOException {
        long length = file.length();
        if (length < 16) return new long[0];

        long[] found = new long[max];
        int count = 0;
        RandomAccessFile raf = new RandomAccessFile(file, "r");
        try {
            final int chunk = 64 * 1024;
            byte[] buffer = new byte[chunk];
            long base = 0;
            int carry = 0;
            while (count < max) {
                raf.seek(base + carry);
                int read = raf.read(buffer, carry, buffer.length - carry);
                if (read <= 0) break;
                int filled = carry + read;

                for (int i = 4; i + 3 < filled && count < max; i++) {
                    if (buffer[i] != FTYP[0] || buffer[i + 1] != FTYP[1]
                            || buffer[i + 2] != FTYP[2] || buffer[i + 3] != FTYP[3]) {
                        continue;
                    }
                    long boxStart = base + i - 4;
                    long boxSize = readUInt32(raf, boxStart);
                    // box 长度要落在文件内，才算一个真的 ftyp
                    if (boxSize >= 8 && boxStart + boxSize <= length) {
                        found[count] = boxStart;
                        count += 1;
                    }
                }

                if (filled < buffer.length) break;
                // 留 8 字节重叠，保证跨块的 ftyp 也能被扫到
                carry = 8;
                System.arraycopy(buffer, filled - carry, buffer, 0, carry);
                base += filled - carry;
            }
        } finally {
            closeQuietly(raf);
        }

        long[] result = new long[count];
        System.arraycopy(found, 0, result, 0, count);
        return result;
    }

    private static long readUInt32(RandomAccessFile raf, long offset) throws IOException {
        raf.seek(offset);
        int b0 = raf.read();
        int b1 = raf.read();
        int b2 = raf.read();
        int b3 = raf.read();
        if (b0 < 0 || b1 < 0 || b2 < 0 || b3 < 0) return -1;
        return ((long) b0 << 24) | ((long) b1 << 16) | ((long) b2 << 8) | (long) b3;
    }

    private static boolean isPlayable(File file) {
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        try {
            retriever.setDataSource(file.getAbsolutePath());
            String width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
            String duration = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            if (width == null || duration == null) return false;
            return Long.parseLong(duration) > 0;
        } catch (Exception e) {
            return false;
        } finally {
            try {
                retriever.release();
            } catch (Exception ignored) {
            }
        }
    }

    private static void copyToFile(Context context, Uri uri, File target) throws IOException {
        InputStream in = context.getContentResolver().openInputStream(uri);
        if (in == null) throw new IOException("读不到这张照片");
        try {
            OutputStream out = new FileOutputStream(target);
            try {
                byte[] buffer = new byte[64 * 1024];
                int n;
                while ((n = in.read(buffer)) > 0) {
                    out.write(buffer, 0, n);
                }
                out.flush();
            } finally {
                closeQuietly(out);
            }
        } finally {
            closeQuietly(in);
        }
    }

    /** 把 source 从 start 到文件末尾整段拷成 target */
    private static void sliceToFile(File source, long start, File target) throws IOException {
        RandomAccessFile raf = new RandomAccessFile(source, "r");
        try {
            raf.seek(start);
            OutputStream out = new FileOutputStream(target);
            try {
                byte[] buffer = new byte[64 * 1024];
                int n;
                while ((n = raf.read(buffer)) > 0) {
                    out.write(buffer, 0, n);
                }
                out.flush();
            } finally {
                closeQuietly(out);
            }
        } finally {
            closeQuietly(raf);
        }
    }

    /** 封面按长边压到 COVER_MAX_EDGE 以内，写失败就当没有封面 */
    private static void writeCover(Context context, Uri uri, File target) {
        InputStream boundsIn = null;
        InputStream decodeIn = null;
        Bitmap bitmap = null;
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            boundsIn = context.getContentResolver().openInputStream(uri);
            if (boundsIn == null) return;
            BitmapFactory.decodeStream(boundsIn, null, bounds);

            int sample = 1;
            int longest = Math.max(bounds.outWidth, bounds.outHeight);
            while (longest / sample > COVER_MAX_EDGE) {
                sample *= 2;
            }

            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inSampleSize = sample;
            decodeIn = context.getContentResolver().openInputStream(uri);
            if (decodeIn == null) return;
            bitmap = BitmapFactory.decodeStream(decodeIn, null, options);
            if (bitmap == null) return;

            File parent = target.getParentFile();
            if (parent == null) return;
            File temp = new File(parent, target.getName() + ".tmp");
            OutputStream out = new FileOutputStream(temp);
            try {
                bitmap.compress(Bitmap.CompressFormat.JPEG, COVER_QUALITY, out);
                out.flush();
            } finally {
                closeQuietly(out);
            }
            deleteQuietly(target);
            if (!temp.renameTo(target)) {
                deleteQuietly(temp);
            }
        } catch (Exception ignored) {
            // 封面拿不到不影响视频播放
        } finally {
            closeQuietly(boundsIn);
            closeQuietly(decodeIn);
            if (bitmap != null) {
                bitmap.recycle();
            }
        }
    }

    private static void deleteQuietly(File file) {
        try {
            if (file != null && file.exists()) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
        } catch (Exception ignored) {
        }
    }

    private static void closeQuietly(Closeable closeable) {
        if (closeable == null) return;
        try {
            closeable.close();
        } catch (Exception ignored) {
        }
    }
}
