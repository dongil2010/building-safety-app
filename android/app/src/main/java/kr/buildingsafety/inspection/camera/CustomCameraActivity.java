package kr.buildingsafety.inspection.camera;

import android.annotation.SuppressLint;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.MeteringRectangle;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.SizeF;
import android.util.TypedValue;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.OrientationEventListener;
import android.view.ScaleGestureDetector;
import android.view.Surface;
import android.view.View;
import android.view.ViewConfiguration;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.annotation.RequiresApi;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.camera2.interop.Camera2CameraControl;
import androidx.camera.camera2.interop.Camera2CameraInfo;
import androidx.camera.camera2.interop.Camera2Interop;
import androidx.camera.camera2.interop.CaptureRequestOptions;
import androidx.camera.camera2.interop.ExperimentalCamera2Interop;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraInfo;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.FocusMeteringAction;
import androidx.camera.core.ImageCapture;
import androidx.camera.extensions.ExtensionMode;
import androidx.camera.extensions.ExtensionsManager;
import androidx.camera.core.ImageCaptureException;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.MeteringPoint;
import androidx.camera.core.Preview;
import androidx.camera.core.ZoomState;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.google.common.util.concurrent.ListenableFuture;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 2026-11-10 앱 전용 촬영 화면(CameraX). 순정 카메라 대신 쓴다.
 * - 폰을 가로로 눕혀 찍는다. 사진은 가로 두 방향(왼쪽으로 눕힘 / 오른쪽으로 눕힘)으로만 저장된다.
 *   화면 배치는 세로 기준으로 고정이라, 조작부(줌 버튼 + 그 아래 줌 막대)는 폰 아래쪽 끝 1/5 안에 모여 있고
 *   가로로 들면 어느 손으로 들든 든 손 엄지 밑에 온다. 글자만 든 방향에 맞춰 돌아간다.
 * - 줌: 줌 막대를 끌면 부드럽게(초광각 ~ 15배), 배율 버튼, 두 손가락 벌리기. 화면을 누르면 그 자리에 초점.
 *   렌즈(초광각·망원·잠망경)는 배율에 맞춰 바꿔 건다 — 따로 열리는 뒤쪽 카메라와, 기본 카메라에 묶인 물리 렌즈를 다 찾는다.
 *   렌즈가 못 내는 배율은 가운데를 잘라 맞춘다(보이는 대로 찍힘). 안 열리는 렌즈는 빼고 기본 렌즈로 찍는다.
 *   세로로 세우면 「가로로 돌려서 찍어 주세요」 경고를 띄우지만 찍히기는 한다(세로 사진으로 저장). 바닥·천장을 향해 눕혀 들면
 *   방향을 알 수 없으므로 오른손으로 든 방향(왼쪽으로 눕힘)으로 저장한다.
 * - 플래시(아이콘, 누를 때마다 바뀜): 끔(번개에 빗금) → 켬(번개) → 자동(번개 A) → 손전등(계속 켜 둠).
 *   끔·켬·자동은 기기에 기억하고 손전등은 다음에 열면 끔으로 돌아온다. 불이 없는 렌즈에서는 버튼을 숨긴다.
 * - 모양: 검정 바탕 + 흰 선 아이콘 + 노란 포인트(ACCENT) 하나. 위쪽은 닫기(X) · 플래시 · 설정(톱니바퀴) 선 아이콘,
 *   배율 버튼은 반투명 캡슐 안의 작은 원(지금 구간만 노란 글자로 실제 배율 표시), 줌 막대는 눈금자 + 노란 바늘,
 *   촬영 버튼은 흰 고리 + 흰 원, 찍은 뒤에는 흰 원의 체크(확인) · 테두리 원의 되돌리기(다시 찍기).
 * - 렌즈를 바꿔 거는 동안(수백 ms)은 직전 화면을 붙잡아 보여 주다가 새 화면이 나오면 겹쳐 넘긴다. 줌을 끄는 중에는
 *   기다리지 않고 그 배율의 렌즈로 바로 바꾼다(2026-11-10: 손이 멈춘 뒤 바꾸던 것은 굼떠서 뺌). 뒤쪽 렌즈 여러 개를 동시에
 *   켜 두는 것은 일반 앱에 허용되지 않아 이렇게 가린다.
 * - 촬영 버튼을 누른 채 버튼 밖으로 끌고 떼면 찍지 않는다(취소). 음량 버튼과 블루투스 리모컨(셔터 버튼)으로도 찍는다.
 * - 버튼 지정(설정 창, 기기에 기억): 촬영 · 줌아웃 · 줌인 칸을 누른 뒤 리모컨(또는 음량) 버튼을 누르면 그 키가 등록된다.
 *   지정 중에 같은 칸을 다시 누르면 지정을 지운다. 줌 키로 지정한 키는 촬영 기본 키(음량 등)보다 먼저 먹는다.
 *   찍은 뒤 확인 화면에서는 촬영 키 = 확인, 줌인·줌아웃 키 = 다시 찍기(화면이 뜨고 0.4초 뒤부터 받는다).
 *   단계 줌: 넓은 쪽은 1.0 → 0.8 → 0.6 → 0.5, 망원 쪽은 1.33배씩(1 → 1.33 → 1.77 → 2.35 …, 최대 15배).
 * - 촬영 방식: 화질 우선이 기본. 설정 창에서 속도 우선으로 바꿀 수 있다(기기에 기억).
 * - 초점: 기본은 화면 정중앙(계속 맞춤). 화면을 누르면 그 자리에 고정되고, 다시 찍기·렌즈 바꿈·새로 열 때 중앙으로 돌아온다.
 * - 촬영 버튼 자리는 위 「설정」 창에서 끌어 옮긴다(기기에 기억). 평소에는 안 움직인다.
 * - 찍은 뒤 「확인」은 촬영 버튼이 있는 쪽에 크게, 「다시 찍기」는 반대쪽. 음량 버튼으로도 찍는다.
 * 결과: 긴 변을 줄이고 바로 세운 JPEG 를 앱 캐시에 두고 그 경로(EXTRA_PATH)를 돌려준다.
 */
public class CustomCameraActivity extends AppCompatActivity {
    public static final String EXTRA_PATH = "path";
    public static final String EXTRA_ERROR = "error";
    public static final String EXTRA_LONG_EDGE = "longEdge";
    public static final String EXTRA_QUALITY = "quality";

    private static final String PREFS = "bsa_camera";
    private static final String KEY_SHUTTER_X = "shutterFx2"; // 촬영 버튼 자리(화면 너비·높이에 대한 비율)
    private static final String KEY_SHUTTER_Y = "shutterFy2";
    private static final String KEY_FLASH = "flashState";
    private static final String KEY_FAST = "fastCapture";
    private static final String KEY_DETAIL = "detailNr"; // 노이즈 제거를 약하게(디테일 우선)
    private static final String KEY_NIGHT = "deviceNight"; // 기기 자체 야간·자동 처리(Extensions)
    private static final String KEY_REMOTE = "remoteKey";
    private static final String KEY_ZOOM_IN = "zoomInKey";
    private static final String KEY_ZOOM_OUT = "zoomOutKey";
    private static final int LEARN_NONE = 0, LEARN_SHUTTER = 1, LEARN_ZOOM_IN = 2, LEARN_ZOOM_OUT = 3;
    private static final float ZOOM_STEP = 1.33f;
    private static final float[] WIDE_STEPS = { 0.5f, 0.6f, 0.8f, 1f };
    private static final int FLASH_OFF = 0, FLASH_ON = 1, FLASH_AUTO = 2, FLASH_TORCH = 3;
    private static final int ICON_CLOSE = 0, ICON_GEAR = 1, ICON_BOLT = 2, ICON_BOLT_SLASH = 3, ICON_BOLT_A = 4, ICON_TORCH = 5,
        ICON_CHECK = 6, ICON_RETRY = 7;
    private static final int STYLE_PLAIN = 0, STYLE_GHOST = 1, STYLE_SOLID = 2; // 바탕 없음 / 반투명 원 / 흰 원
    private static final int ACCENT = 0xFFFFD60A;
    private static final float DEF_FX = 0.5f;
    private static final float DEF_FY = 0.74f;
    private static final float MAX_ZOOM = 15f;
    private static final float[] ZOOM_STEPS = { 1f, 2f, 5f, 10f, 15f };
    private static final int MAX_CHIPS = 7;
    private static final int LENS_SWITCH_DELAY_MS = 40; // 2026-11-10 끄는 중에도 바로 바꾼다(기다리면 굼떠 보임)
    private static final int LENS_SWITCH_WIDER_MS = 40;
    private static final int LENS_WATCHDOG_MS = 3000;
    private static final Object WATCHDOG = new Object();

    /** 배율에 맞춰 바꿔 거는 렌즈 하나. */
    private static class Lens {
        float ratio = 1f;          // 기본 렌즈 = 1
        CameraSelector selector;   // 따로 열리는 카메라(없으면 기본 뒤쪽 카메라)
        String physicalId;         // 기본 카메라에 묶인 물리 렌즈(없으면 null)
        boolean bad;               // 열어 봤더니 안 됨
    }

    private FrameLayout rootView;
    private PreviewView previewView;
    private FrameLayout previewBox;
    private ImageView reviewImage;
    private View focusRing;
    private GradientDrawable focusRingBg;
    private boolean focusTapped;
    private LinearLayout topBar;
    private LinearLayout zoomArea;
    private LinearLayout zoomRow;
    private ZoomSlider zoomSlider;
    private IconView closeButton;
    private IconView settingsButton;
    private IconView torchButton;
    private FrameLayout reviewBar;
    private ShutterView shutter;
    private View shotBlink;
    private ImageView freezeView;
    private Bitmap freezeBitmap;
    private float freezeZoom = 1f;
    private float freezeScale = 1f;
    private boolean freezeFading;
    private final Runnable releaseFreezeTask = this::releaseFreeze;
    private int activeChip = -2;
    private IconView confirmButton;
    private IconView retakeButton;
    private FrameLayout settingsPanel;
    private LinearLayout settingsBox;
    private TextView settingsText;

    private final List<TextView> zoomChips = new ArrayList<>();
    private final List<Float> zoomChipValues = new ArrayList<>();
    private final List<Lens> lenses = new ArrayList<>();
    private final Lens mainLens = new Lens();
    private Lens lens = mainLens;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable switchLensTask = this::switchLensNow;
    private ExecutorService io;
    private ProcessCameraProvider provider;
    private Camera camera;
    private Preview preview;
    private ImageCapture imageCapture;
    private OrientationEventListener orientationListener;

    private float zoom = 1f;          // 화면에 보이는 배율(초광각 < 1 ≤ 망원)
    private float extraCrop = 1f;     // 렌즈가 못 내는 만큼 가운데를 자르는 배율
    private volatile float extraCropAtShot = 1f;
    private float camMin = 1f;        // 지금 걸린 렌즈의 기기 줌 범위
    private float camMax = 1f;
    private float mainMin = 1f;       // 기본 렌즈의 최소 줌(1 미만이면 초광각까지 한 렌즈로 됨)
    private float mainMax = 1f;       // 기본 카메라의 최대 줌(이 안의 렌즈 교체는 기기가 끊김 없이 한다)
    private boolean mainRangeKnown;
    private boolean switchPending;

    private int landRotation = Surface.ROTATION_90; // 왼쪽으로 눕힘(오른손으로 듦)이 기본
    private boolean busy;
    private int flashMode = FLASH_OFF;
    private boolean settingsMode;
    private boolean fastCapture;
    private boolean detailFirst = true;
    /**
     * 2026-12-14: 어두운 곳 사진이 뭉개지는 것을 노이즈 제거 설정만으로는 못 막는 기기가 있다(기기가 무시).
     * 순정 카메라처럼 여러 장을 합치는 기기 자체 처리(CameraX Extensions: AUTO, 없으면 NIGHT)를 기본 렌즈에 건다.
     */
    private boolean deviceNight = true;
    private ExtensionsManager extMgr;
    private int extMode = -1;          // 지금 걸린 확장(-1 = 없음)
    private boolean extBroken;         // 확장으로 열다 실패 — 이 화면에서는 다시 쓰지 않는다
    private TextView nightButton;
    private TextView detailButton;   // 2026-12-14 [U41] 기기 확장(야간·자동)이 걸리면 이 설정은 쉰다 — 버튼에 그 사실을 보인다
    private boolean centerAf;
    private int remoteKey = KeyEvent.KEYCODE_UNKNOWN; // 직접 지정한 리모컨 촬영 키(없으면 UNKNOWN)
    private int zoomInKey = KeyEvent.KEYCODE_UNKNOWN;
    private int zoomOutKey = KeyEvent.KEYCODE_UNKNOWN;
    private long reviewShownAt;
    private int learnTarget = LEARN_NONE; // 지금 버튼을 기다리는 칸
    private TextView remoteButton;
    private TextView zoomInButton;
    private TextView zoomOutButton;
    private boolean portraitHeld;
    private int portraitRotation = Surface.ROTATION_0; // 세로로 세웠을 때 사진 방향(거꾸로 들면 180)
    private TextView portraitWarning;
    /** 2026-12-13 [U17] 지금 찍으면 저장될 방향(가로/세로) 작은 배지 — 천장·바닥을 찍을 때 헷갈리지 않게 */
    private TextView orientBadge;
    private boolean flatHeld;  // 바닥·천장을 향해 눕혀 듦(방향을 알 수 없어 가로로 저장)
    private float shutterFx = DEF_FX;
    private float shutterFy = DEF_FY;
    private boolean shutterDragging;
    private float downRawX, downRawY, downViewX, downViewY;
    private Boolean confirmOnLeft;
    private int longEdge = 2000;
    private int quality = 90;
    private File shotFile;
    private Bitmap shotBitmap;
    private Bitmap shotDisplay;
    /** 2026-12-03 보안 진단 D-4: 렌즈를 바꿀 때마다(bind) 배율 감시가 하나씩 쌓였다 — 앞 것을 떼고 붙인다 */
    private androidx.lifecycle.LiveData<ZoomState> zoomLive;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        longEdge = Math.max(640, Math.min(6000, getIntent().getIntExtra(EXTRA_LONG_EDGE, 2000)));
        quality = Math.max(50, Math.min(100, getIntent().getIntExtra(EXTRA_QUALITY, 90)));
        shutterFx = Math.max(0f, Math.min(1f, prefs().getFloat(KEY_SHUTTER_X, DEF_FX)));
        shutterFy = Math.max(0f, Math.min(1f, prefs().getFloat(KEY_SHUTTER_Y, DEF_FY)));
        fastCapture = prefs().getBoolean(KEY_FAST, false);
        detailFirst = prefs().getBoolean(KEY_DETAIL, true);
        deviceNight = prefs().getBoolean(KEY_NIGHT, true);
        remoteKey = prefs().getInt(KEY_REMOTE, KeyEvent.KEYCODE_UNKNOWN);
        zoomInKey = prefs().getInt(KEY_ZOOM_IN, KeyEvent.KEYCODE_UNKNOWN);
        zoomOutKey = prefs().getInt(KEY_ZOOM_OUT, KeyEvent.KEYCODE_UNKNOWN);
        int fm = prefs().getInt(KEY_FLASH, FLASH_OFF);
        flashMode = (fm == FLASH_ON || fm == FLASH_AUTO) ? fm : FLASH_OFF;
        io = Executors.newSingleThreadExecutor();
        lenses.add(mainLens);
        buildUi();
        updatePortraitWarning(); // 저장 방향 배지 첫 표시
        orientationListener = new OrientationEventListener(this) {
            @Override
            public void onOrientationChanged(int o) {
                int rot;
                boolean portrait = false;
                boolean flat = o < 0;
                if (flat != flatHeld) {
                    flatHeld = flat;
                    updatePortraitWarning();
                }
                if (o < 0) {
                    rot = Surface.ROTATION_90;      // 바닥·천장을 향함: 오른손으로 든 방향 기준
                } else if (o >= 45 && o < 135) {
                    rot = Surface.ROTATION_270;     // 오른쪽으로 눕힘(왼손)
                } else if (o >= 225 && o < 315) {
                    rot = Surface.ROTATION_90;      // 왼쪽으로 눕힘(오른손)
                } else {
                    rot = landRotation;             // 세로로 세움: 경고는 띄우되 찍히면 세로 사진으로 저장
                    portrait = true;
                    int pr = o >= 135 && o < 225 ? Surface.ROTATION_180 : Surface.ROTATION_0;
                    if (pr != portraitRotation) {
                        portraitRotation = pr;
                        if (portraitHeld) updatePortraitWarning(); // 배지 글자를 거꾸로 든 쪽으로
                    }
                }
                if (portrait != portraitHeld) {
                    portraitHeld = portrait;
                    updatePortraitWarning();
                }
                if (rot != landRotation) {
                    landRotation = rot;
                    applyUiRotation();
                    updatePortraitWarning();
                }
            }
        };
        startCamera();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (orientationListener.canDetectOrientation()) orientationListener.enable();
        // 2026-12-15 [U49] 화면을 껐다 켜거나 다른 앱에 다녀오면 OS가 손전등을 꺼서 버튼만 켜짐으로 남았다
        if (flashMode == FLASH_TORCH) restoreTorch(3);
    }

    /** 손전등을 다시 켠다. 카메라가 아직 덜 열렸으면 잠시 뒤 다시 하고, 끝내 안 되면 버튼을 「끔」으로 맞춘다. */
    private void restoreTorch(int triesLeft) {
        final Camera cam = camera;
        if (cam == null || !cam.getCameraInfo().hasFlashUnit()) return;   // 아직 안 걸렸으면 bind()가 켠다
        final ListenableFuture<Void> f = cam.getCameraControl().enableTorch(true);
        f.addListener(() -> {
            try {
                f.get();
            } catch (Exception e) {
                if (cam != camera || flashMode != FLASH_TORCH || isFinishing()
                    || !getLifecycle().getCurrentState().isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) return;
                if (triesLeft > 1) {
                    handler.postDelayed(() -> { if (flashMode == FLASH_TORCH && !isFinishing()) restoreTorch(triesLeft - 1); }, 400);
                    return;
                }
                android.util.Log.w("BsaCamera", "torch restore failed", e);
                flashMode = FLASH_OFF;
                updateFlashButton();
            }
        }, ContextCompat.getMainExecutor(this));
    }

    @Override
    protected void onPause() {
        super.onPause();
        orientationListener.disable();
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    /** 글자가 든 방향에서 바로 보이게 돌릴 각도. */
    private float uiAngle() {
        return landRotation == Surface.ROTATION_90 ? 90f : -90f;
    }

    // ───────── 화면 ─────────

    @SuppressLint("ClickableViewAccessibility")
    private void buildUi() {
        FrameLayout root = new FrameLayout(this);
        rootView = root;
        root.setBackgroundColor(Color.BLACK);
        // 글자를 90도 돌리면 버튼이 제 줄 밖으로 나간다 — 잘리지 않게 둔다
        root.setClipChildren(false);
        root.setClipToPadding(false);

        previewView = new PreviewView(this);
        // 찍히는 범위와 보이는 범위를 같게(잘라서 채우지 않음)
        previewView.setScaleType(PreviewView.ScaleType.FIT_CENTER);
        // 미리보기는 사진 비율(4:3) 상자 안에만 그린다. 고배율에서 미리보기를 키워도(extraCrop) 상자 밖으로
        // 번지지 않게 상자 테두리에서 자른다 — 자르기가 먹도록 TextureView 방식으로 띄운다.
        previewView.setImplementationMode(PreviewView.ImplementationMode.COMPATIBLE);
        previewBox = new FrameLayout(this);
        previewBox.addView(previewView, new FrameLayout.LayoutParams(-1, -1));
        // 렌즈를 바꿔 거는 동안 보여 줄 직전 화면
        freezeView = new ImageView(this);
        freezeView.setScaleType(ImageView.ScaleType.FIT_XY);
        freezeView.setVisibility(View.GONE);
        previewBox.addView(freezeView, new FrameLayout.LayoutParams(-1, -1));
        previewView.getPreviewStreamState().observe(this, st -> {
            if (st == PreviewView.StreamState.STREAMING) releaseFreeze();
        });
        // 찍는 순간 잠깐 어두워지는 깜빡임
        shotBlink = new View(this);
        shotBlink.setBackgroundColor(Color.BLACK);
        shotBlink.setAlpha(0f);
        previewBox.addView(shotBlink, new FrameLayout.LayoutParams(-1, -1));
        previewBox.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> v.setClipBounds(new Rect(0, 0, r - l, b - t)));
        root.addView(previewBox, new FrameLayout.LayoutParams(-1, -1, Gravity.CENTER));

        // 초점 자리 표시: 기본은 정중앙(흰색), 눌러서 잡으면 그 자리(노란색)
        focusRing = new View(this);
        focusRingBg = new GradientDrawable();
        focusRingBg.setShape(GradientDrawable.OVAL);
        focusRingBg.setColor(Color.TRANSPARENT);
        focusRingBg.setStroke(Math.max(2, dp(1)), Color.argb(170, 255, 255, 255));
        focusRing.setBackground(focusRingBg);
        root.addView(focusRing, new FrameLayout.LayoutParams(dp(72), dp(72)));

        reviewImage = new ImageView(this);
        reviewImage.setBackgroundColor(Color.BLACK);
        reviewImage.setScaleType(ImageView.ScaleType.FIT_CENTER);
        reviewImage.setVisibility(View.GONE);
        root.addView(reviewImage, new FrameLayout.LayoutParams(-1, -1));

        // 위: 닫기 · 플래시 · 설정
        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(8), dp(6), dp(8), dp(20));
        topBar.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[] { 0x99000000, 0x00000000 }));
        topBar.setClipChildren(false);
        topBar.setClipToPadding(false);
        closeButton = new IconView(ICON_CLOSE, "닫기", STYLE_PLAIN);
        closeButton.setOnClickListener(v -> cancel());
        topBar.addView(closeButton, new LinearLayout.LayoutParams(dp(48), dp(48)));
        topBar.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));
        torchButton = new IconView(ICON_BOLT_SLASH, "플래시", STYLE_PLAIN);
        torchButton.setVisibility(View.GONE);
        torchButton.setOnClickListener(v -> cycleFlash());
        LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(dp(48), dp(48));
        tlp.rightMargin = dp(4);
        topBar.addView(torchButton, tlp);
        settingsButton = new IconView(ICON_GEAR, "설정", STYLE_PLAIN);
        settingsButton.setOnClickListener(v -> setSettingsMode(true));
        topBar.addView(settingsButton, new LinearLayout.LayoutParams(dp(48), dp(48)));
        root.addView(topBar, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));

        // 세로로 세웠을 때 경고(글자는 세로 기준으로 바로 보임). 누르는 것은 막지 않는다.
        portraitWarning = new TextView(this);
        portraitWarning.setText("가로로 돌려서 찍어 주세요");
        portraitWarning.setTextColor(Color.WHITE);
        portraitWarning.setTypeface(Typeface.DEFAULT_BOLD);
        portraitWarning.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 15);
        portraitWarning.setGravity(Gravity.CENTER);
        GradientDrawable warnBg = new GradientDrawable();
        warnBg.setCornerRadius(dp(26));
        warnBg.setColor(Color.argb(228, 28, 28, 30));
        warnBg.setStroke(Math.max(2, dp(1)), ACCENT);
        portraitWarning.setBackground(warnBg);
        portraitWarning.setVisibility(View.GONE);
        root.addView(portraitWarning, new FrameLayout.LayoutParams(dp(250), dp(52), Gravity.CENTER));

        // 저장 방향 배지(위쪽 가운데). 글자는 든 방향에 맞춰 돌린다.
        orientBadge = new TextView(this);
        orientBadge.setTextColor(Color.WHITE);
        orientBadge.setTypeface(Typeface.DEFAULT_BOLD);
        orientBadge.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 12);
        orientBadge.setGravity(Gravity.CENTER);
        orientBadge.setPadding(dp(10), dp(4), dp(10), dp(4));
        GradientDrawable badgeBg = new GradientDrawable();
        badgeBg.setCornerRadius(dp(14));
        badgeBg.setColor(Color.argb(170, 0, 0, 0));
        badgeBg.setStroke(Math.max(1, dp(1)), Color.argb(150, 255, 255, 255));
        orientBadge.setBackground(badgeBg);
        FrameLayout.LayoutParams badgeLp = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        badgeLp.topMargin = dp(64);
        root.addView(orientBadge, badgeLp);

        // 맨 아래(화면 1/5 안): 배율 글자 · 배율 버튼 · 그 아래 줌 막대
        zoomArea = new LinearLayout(this);
        zoomArea.setOrientation(LinearLayout.VERTICAL);
        zoomArea.setGravity(Gravity.CENTER_HORIZONTAL);
        zoomArea.setClipChildren(false);
        zoomArea.setClipToPadding(false);
        zoomArea.setPadding(0, dp(16), 0, dp(4));
        zoomArea.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, new int[] { 0xB0000000, 0x00000000 }));

        // 배율 버튼: 반투명 캡슐 안의 작은 원들
        zoomRow = new LinearLayout(this);
        zoomRow.setOrientation(LinearLayout.HORIZONTAL);
        zoomRow.setGravity(Gravity.CENTER);
        zoomRow.setPadding(dp(4), dp(4), dp(4), dp(4));
        zoomRow.setClipChildren(false);
        zoomRow.setClipToPadding(false);
        GradientDrawable capsule = new GradientDrawable();
        capsule.setCornerRadius(dp(26));
        capsule.setColor(Color.argb(96, 0, 0, 0));
        zoomRow.setBackground(capsule);
        LinearLayout.LayoutParams zlp = new LinearLayout.LayoutParams(-2, -2);
        zlp.bottomMargin = dp(6);
        zoomArea.addView(zoomRow, zlp);

        zoomSlider = new ZoomSlider();
        // 줌 막대 폭은 화면의 3/5(가운데) — 엄지가 닿는 범위 안에서 끝까지 끌 수 있게
        LinearLayout sliderRow = new LinearLayout(this);
        sliderRow.setOrientation(LinearLayout.HORIZONTAL);
        sliderRow.setWeightSum(5f);
        sliderRow.setClipChildren(false);
        sliderRow.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));
        sliderRow.addView(zoomSlider, new LinearLayout.LayoutParams(0, dp(60), 3f));
        sliderRow.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));
        zoomArea.addView(sliderRow, new LinearLayout.LayoutParams(-1, -2));
        root.addView(zoomArea, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));

        // 찍은 뒤: 확인 · 다시 찍기
        reviewBar = new FrameLayout(this);
        reviewBar.setVisibility(View.GONE);
        reviewBar.setClipChildren(false);
        confirmButton = new IconView(ICON_CHECK, "확인", STYLE_SOLID);
        confirmButton.setOnClickListener(v -> confirm());
        reviewBar.addView(confirmButton, new FrameLayout.LayoutParams(dp(76), dp(76)));
        retakeButton = new IconView(ICON_RETRY, "다시 찍기", STYLE_GHOST);
        retakeButton.setOnClickListener(v -> retake());
        reviewBar.addView(retakeButton, new FrameLayout.LayoutParams(dp(56), dp(56)));
        reviewBar.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, new int[] { 0xB0000000, 0x00000000 }));
        root.addView(reviewBar, new FrameLayout.LayoutParams(-1, dp(140), Gravity.BOTTOM));

        // 설정 창: 촬영 버튼 자리 옮기기(촬영 버튼보다 아래에 깔린다)
        settingsPanel = new FrameLayout(this);
        settingsPanel.setBackgroundColor(Color.argb(120, 0, 0, 0));
        settingsPanel.setClickable(true);
        settingsPanel.setClipChildren(false);
        settingsPanel.setVisibility(View.GONE);
        settingsBox = new LinearLayout(this);
        settingsBox.setOrientation(LinearLayout.VERTICAL);
        settingsBox.setGravity(Gravity.CENTER_HORIZONTAL);
        settingsBox.setPadding(dp(22), dp(20), dp(22), dp(18));
        GradientDrawable sheet = new GradientDrawable();
        sheet.setCornerRadius(dp(22));
        sheet.setColor(Color.argb(244, 28, 28, 30));
        settingsBox.setBackground(sheet);
        TextView settingsTitle = new TextView(this);
        settingsTitle.setText("촬영 버튼 자리");
        settingsTitle.setTextColor(Color.WHITE);
        settingsTitle.setTypeface(Typeface.DEFAULT_BOLD);
        settingsTitle.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 17);
        settingsBox.addView(settingsTitle, new LinearLayout.LayoutParams(-2, -2));
        TextView settingsHint = new TextView(this);
        settingsHint.setText("노란 촬영 버튼을 끌어서 옮기세요");
        settingsHint.setTextColor(Color.argb(205, 235, 235, 245));
        settingsHint.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 13);
        LinearLayout.LayoutParams hlp = new LinearLayout.LayoutParams(-2, -2);
        hlp.topMargin = dp(6);
        settingsBox.addView(settingsHint, hlp);
        settingsText = new TextView(this);
        settingsText.setTextColor(Color.argb(150, 235, 235, 245));
        settingsText.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 12);
        settingsText.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(dp(236), -2);
        ilp.topMargin = dp(10);
        settingsBox.addView(settingsText, ilp);
        // 촬영 방식: 화질 우선(기본) ↔ 속도 우선
        TextView modeButton = pillButton(captureModeText(), 0xFF3A3A3C, Color.WHITE);
        modeButton.setOnClickListener(v -> {
            fastCapture = !fastCapture;
            prefs().edit().putBoolean(KEY_FAST, fastCapture).apply();
            modeButton.setText(captureModeText());
            if (provider != null) bind();
        });
        LinearLayout.LayoutParams mlp = new LinearLayout.LayoutParams(dp(226), dp(44));
        mlp.topMargin = dp(16);
        settingsBox.addView(modeButton, mlp);
        // 노이즈 제거: 약하게(기본 — 균열·글자가 뭉개지지 않게) ↔ 기기 기본(깨끗하지만 뭉개짐)
        detailButton = pillButton(detailText(), 0xFF3A3A3C, Color.WHITE);
        detailButton.setOnClickListener(v -> {
            detailFirst = !detailFirst;
            prefs().edit().putBoolean(KEY_DETAIL, detailFirst).apply();
            if (provider != null) bind(); // 촬영 요청에 직접 거는 노이즈 제거도 바꾸려면 다시 건다
            syncDetailButton();
            if (extMode >= 0) {
                Toast.makeText(this, "지금은 기기 야간·자동 처리가 켜져 있어 노이즈 제거 설정이 적용되지 않습니다. 「어두운 곳」을 끄면 적용됩니다.", Toast.LENGTH_LONG).show();
            }
        });
        LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(dp(226), dp(44));
        dlp.topMargin = dp(8);
        settingsBox.addView(detailButton, dlp);
        // 어두운 곳: 기기 야간·자동 처리(기본) ↔ 끔
        nightButton = pillButton(nightText(), 0xFF3A3A3C, Color.WHITE);
        nightButton.setOnClickListener(v -> {
            deviceNight = !deviceNight;
            prefs().edit().putBoolean(KEY_NIGHT, deviceNight).apply();
            if (provider != null) bind();
            nightButton.setText(nightText());
        });
        LinearLayout.LayoutParams nlp = new LinearLayout.LayoutParams(dp(226), dp(44));
        nlp.topMargin = dp(8);
        settingsBox.addView(nightButton, nlp);
        // 버튼 지정: 칸을 누른 뒤 리모컨(음량) 버튼을 누르면 그 키로 촬영 / 줌아웃 / 줌인
        remoteButton = pillButton("", 0xFF3A3A3C, Color.WHITE);
        remoteButton.setOnClickListener(v -> toggleLearn(LEARN_SHUTTER));
        LinearLayout.LayoutParams klp = new LinearLayout.LayoutParams(dp(226), dp(44));
        klp.topMargin = dp(8);
        settingsBox.addView(remoteButton, klp);
        LinearLayout zoomKeyRow = new LinearLayout(this);
        zoomKeyRow.setOrientation(LinearLayout.HORIZONTAL);
        zoomOutButton = pillButton("", 0xFF3A3A3C, Color.WHITE);
        zoomOutButton.setOnClickListener(v -> toggleLearn(LEARN_ZOOM_OUT));
        LinearLayout.LayoutParams zolp = new LinearLayout.LayoutParams(dp(109), dp(44));
        zolp.rightMargin = dp(8);
        zoomKeyRow.addView(zoomOutButton, zolp);
        zoomInButton = pillButton("", 0xFF3A3A3C, Color.WHITE);
        zoomInButton.setOnClickListener(v -> toggleLearn(LEARN_ZOOM_IN));
        zoomKeyRow.addView(zoomInButton, new LinearLayout.LayoutParams(dp(109), dp(44)));
        for (TextView t : new TextView[] { remoteButton, zoomOutButton, zoomInButton }) {
            t.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 13);
            t.setSingleLine(true);
            t.setEllipsize(android.text.TextUtils.TruncateAt.END);
            t.setPadding(dp(8), 0, dp(8), 0);
        }
        LinearLayout.LayoutParams zklp = new LinearLayout.LayoutParams(-2, -2);
        zklp.topMargin = dp(8);
        settingsBox.addView(zoomKeyRow, zklp);
        updateKeyButtons();
        LinearLayout settingsButtons = new LinearLayout(this);
        settingsButtons.setOrientation(LinearLayout.HORIZONTAL);
        settingsButtons.setGravity(Gravity.CENTER);
        TextView resetButton = pillButton("기본 자리", 0xFF3A3A3C, Color.WHITE);
        resetButton.setOnClickListener(v -> {
            shutterFx = DEF_FX;
            shutterFy = DEF_FY;
            saveShutterPos();
            placeShutter();
        });
        LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(dp(108), dp(44));
        rlp.rightMargin = dp(10);
        settingsButtons.addView(resetButton, rlp);
        TextView doneButton = pillButton("완료", ACCENT, 0xFF111111);
        doneButton.setOnClickListener(v -> setSettingsMode(false));
        settingsButtons.addView(doneButton, new LinearLayout.LayoutParams(dp(108), dp(44)));
        LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(-2, -2);
        blp.topMargin = dp(10);
        settingsBox.addView(settingsButtons, blp);
        settingsPanel.addView(settingsBox, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        root.addView(settingsPanel, new FrameLayout.LayoutParams(-1, -1));

        // 촬영 버튼(자리는 설정 창에서만 옮긴다)
        shutter = new ShutterView();
        shutter.setContentDescription("촬영");
        shutter.setOnTouchListener(this::onShutterTouch);
        root.addView(shutter, new FrameLayout.LayoutParams(dp(84), dp(84)));
        root.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
            placeShutter();
            fitPreviewBox();
            if (!focusTapped) centerFocusRing();
        });

        // 상태 표시줄·하단 버튼 자리만큼 안쪽으로
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return insets;
        });

        // 두 손가락 벌리기 = 줌, 한 번 누르기 = 초점
        ScaleGestureDetector pinch = new ScaleGestureDetector(this, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            @Override
            public boolean onScale(@NonNull ScaleGestureDetector d) {
                setZoom(zoom * d.getScaleFactor());
                return true;
            }
        });
        GestureDetector tap = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onSingleTapUp(@NonNull MotionEvent e) {
                focusAt(e.getX(), e.getY());
                return true;
            }
        });
        previewView.setOnTouchListener((v, e) -> {
            pinch.onTouchEvent(e);
            if (!pinch.isInProgress()) tap.onTouchEvent(e);
            return true;
        });

        applyUiRotation();
        setContentView(root);
    }

    private TextView pillButton(String text, int bgColor, int textColor) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextColor(textColor);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 15);
        t.setGravity(Gravity.CENTER);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(22));
        bg.setColor(bgColor);
        t.setBackground(bg);
        return t;
    }

    /** 화면 배치는 그대로 두고 글자만 든 방향(가로 두 방향)에 맞춰 돌린다. */
    private void applyUiRotation() {
        float a = uiAngle();
        closeButton.setRotation(a);
        torchButton.setRotation(a);
        settingsButton.setRotation(a);
        for (TextView chip : zoomChips) chip.setRotation(a);
        confirmButton.setRotation(a);
        retakeButton.setRotation(a);
        settingsBox.setRotation(a);
        zoomSlider.invalidate();
    }

    /** 미리보기 상자를 화면 안에 들어가는 가장 큰 3:4(세로 기준) 크기로 맞춘다. */
    private void fitPreviewBox() {
        int w = rootView.getWidth() - rootView.getPaddingLeft() - rootView.getPaddingRight();
        int h = rootView.getHeight() - rootView.getPaddingTop() - rootView.getPaddingBottom();
        if (w <= 0 || h <= 0) return;
        int bw = Math.min(w, Math.round(h * 3f / 4f));
        int bh = Math.min(h, Math.round(bw * 4f / 3f));
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) previewBox.getLayoutParams();
        if (lp.width == bw && lp.height == bh) return;
        rootView.post(() -> {
            FrameLayout.LayoutParams p2 = (FrameLayout.LayoutParams) previewBox.getLayoutParams();
            p2.width = bw;
            p2.height = bh;
            previewBox.setLayoutParams(p2);
        });
    }

    private void updatePortraitWarning() {
        boolean idle = !settingsMode && reviewBar.getVisibility() != View.VISIBLE;
        boolean show = portraitHeld && idle;
        portraitWarning.setVisibility(show ? View.VISIBLE : View.GONE);
        updateOrientBadge(idle);
    }

    /** 지금 셔터를 누르면 저장될 방향. 세로로 세웠으면 세로, 눕혀 들었으면 가로(오른손 기준) */
    private void updateOrientBadge(boolean idle) {
        if (orientBadge == null) return;
        String text;
        if (portraitHeld) text = "▯ 세로로 저장";
        else if (flatHeld) text = "▭ 가로로 저장 (눕혀 듦)";
        else text = "▭ 가로로 저장";
        orientBadge.setText(text);
        orientBadge.setContentDescription("저장 방향: " + (portraitHeld ? "세로" : "가로"));
        orientBadge.setRotation(portraitHeld ? (portraitRotation == Surface.ROTATION_180 ? 180f : 0f) : uiAngle());
        orientBadge.setVisibility(idle ? View.VISIBLE : View.GONE);
    }

    // ───────── 촬영 버튼 자리 ─────────

    private void setSettingsMode(boolean on) {
        settingsMode = on;
        if (!on && learnTarget != LEARN_NONE) {
            learnTarget = LEARN_NONE;
            updateKeyButtons();
        }
        settingsPanel.setVisibility(on ? View.VISIBLE : View.GONE);
        updatePortraitWarning();
        // 옮길 수 있을 때는 노란 테두리
        shutter.setMovable(on);
        if (on) {
            StringBuilder sb = new StringBuilder("찾은 렌즈  ");
            for (int i = 0; i < lenses.size(); i++) {
                Lens l = lenses.get(i);
                if (i > 0) sb.append(" · ");
                sb.append(ratioText(l == mainLens && mainMin < 0.95f ? mainMin : l.ratio));
                if (l == mainLens && mainMin < 0.95f) sb.append("~");
                if (l.bad) sb.append("(안 열림)");
            }
            settingsText.setText(sb.toString());
        }
    }

    private void saveShutterPos() {
        prefs().edit().putFloat(KEY_SHUTTER_X, shutterFx).putFloat(KEY_SHUTTER_Y, shutterFy).apply();
    }

    private int shutterRangeX() {
        return rootView.getWidth() - rootView.getPaddingLeft() - rootView.getPaddingRight() - dp(84);
    }

    private int shutterRangeY() {
        return rootView.getHeight() - rootView.getPaddingTop() - rootView.getPaddingBottom() - dp(84);
    }

    /** 기억한 자리에 촬영 버튼을 놓고, 확인 버튼을 촬영 버튼이 있는 쪽에 둔다. */
    private void placeShutter() {
        int w = shutterRangeX();
        int h = shutterRangeY();
        if (w <= 0 || h <= 0) return;
        if (!shutterDragging) {
            shutter.setX(rootView.getPaddingLeft() + shutterFx * w);
            shutter.setY(rootView.getPaddingTop() + shutterFy * h);
        }
        boolean left = shutterFx < 0.5f;
        if (confirmOnLeft == null || confirmOnLeft != left) {
            confirmOnLeft = left;
            place(confirmButton, left ? Gravity.LEFT : Gravity.RIGHT, dp(40));
            place(retakeButton, left ? Gravity.RIGHT : Gravity.LEFT, dp(48));
        }
    }

    private void place(View v, int horizontalGravity, int sideMargin) {
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) v.getLayoutParams();
        lp.gravity = horizontalGravity | Gravity.CENTER_VERTICAL;
        lp.leftMargin = sideMargin;
        lp.rightMargin = sideMargin;
        v.setLayoutParams(lp);
    }

    private boolean insideShutter(View v, MotionEvent e) {
        float slop = dp(10);
        return e.getX() >= -slop && e.getY() >= -slop && e.getX() <= v.getWidth() + slop && e.getY() <= v.getHeight() + slop;
    }

    /** 평소: 누르면 촬영. 설정 창: 끌어서 옮긴다(찍지 않음). */
    private boolean onShutterTouch(View v, MotionEvent e) {
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                downRawX = e.getRawX();
                downRawY = e.getRawY();
                downViewX = v.getX();
                downViewY = v.getY();
                shutterDragging = false;
                shutter.setPressedLook(true);
                return true;
            case MotionEvent.ACTION_MOVE: {
                if (!settingsMode) {
                    shutter.setPressedLook(insideShutter(v, e)); // 밖으로 나가면 눌림 표시를 풀어 취소됨을 보여 준다
                    return true;
                }
                float dx = e.getRawX() - downRawX;
                float dy = e.getRawY() - downRawY;
                if (!shutterDragging && Math.hypot(dx, dy) > ViewConfiguration.get(this).getScaledTouchSlop()) shutterDragging = true;
                int w = shutterRangeX();
                int h = shutterRangeY();
                if (shutterDragging && w > 0 && h > 0) {
                    float x = Math.max(rootView.getPaddingLeft(), Math.min(rootView.getPaddingLeft() + w, downViewX + dx));
                    float y = Math.max(rootView.getPaddingTop(), Math.min(rootView.getPaddingTop() + h, downViewY + dy));
                    v.setX(x);
                    v.setY(y);
                    shutterFx = (x - rootView.getPaddingLeft()) / w;
                    shutterFy = (y - rootView.getPaddingTop()) / h;
                }
                return true;
            }
            case MotionEvent.ACTION_UP:
                shutter.setPressedLook(false);
                if (shutterDragging) {
                    shutterDragging = false;
                    saveShutterPos();
                    placeShutter();
                } else if (!settingsMode && insideShutter(v, e)) {
                    shoot(); // 버튼 밖에서 손을 떼면 찍지 않는다
                }
                return true;
            case MotionEvent.ACTION_CANCEL:
                shutter.setPressedLook(false);
                shutterDragging = false;
                placeShutter();
                return true;
            default:
                return true;
        }
    }

    // ───────── 카메라·렌즈 ─────────

    private void startCamera() {
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(this);
        future.addListener(() -> {
            try {
                provider = future.get();
            } catch (Exception e) {
                android.util.Log.w("BsaCamera", "camera open failed", e);   // 2026-12-14 [T33] 영문 예외는 로그에만
                fail("카메라를 열지 못했습니다. 다른 카메라 앱을 닫고 다시 눌러 주세요.");
                return;
            }
            // 기기 야간·자동 처리 확장을 알아본 뒤 건다(안 되면 그냥 건다)
            try {
                ListenableFuture<ExtensionsManager> ef = ExtensionsManager.getInstanceAsync(this, provider);
                ef.addListener(() -> {
                    try { extMgr = ef.get(); } catch (Throwable ignored) { extMgr = null; }
                    if (isFinishing() || isDestroyed()) return;
                    bind();
                }, ContextCompat.getMainExecutor(this));
            } catch (Throwable t) {
                bind();
            }
        }, ContextCompat.getMainExecutor(this));
    }

    /** 지금 고른 렌즈(lens)를 건다. 안 걸리면 그 렌즈를 빼고 기본 렌즈로. */
    private void bind() {
        handler.removeCallbacks(switchLensTask);
        switchPending = false;
        handler.removeCallbacksAndMessages(WATCHDOG);
        try {
            provider.unbindAll();
            Preview.Builder pb = new Preview.Builder();
            ImageCapture.Builder ib = new ImageCapture.Builder()
                .setCaptureMode(captureMode())
                .setFlashMode(captureFlashMode());
            if (lens.physicalId != null && Build.VERSION.SDK_INT >= 28) usePhysicalLens(pb, ib, lens.physicalId);
            CameraSelector selector = lens.selector != null ? lens.selector : CameraSelector.DEFAULT_BACK_CAMERA;
            extMode = pickExtension(selector);
            if (extMode >= 0) selector = extMgr.getExtensionEnabledCameraSelector(selector, extMode);
            else if (detailFirst) lightenStillNoise(ib, selector); // 확장이 걸리면 기기 처리에 맡긴다
            preview = pb.build();
            preview.setSurfaceProvider(previewView.getSurfaceProvider());
            imageCapture = ib.build();
            camera = provider.bindToLifecycle(this, selector, preview, imageCapture);
        } catch (Exception e) {
            if (extMode >= 0) { // 확장으로 못 열면 확장 없이 다시
                extBroken = true;
                extMode = -1;
                bind();
                return;
            }
            if (lens != mainLens) {
                dropLens(lens);
                return;
            }
            android.util.Log.w("BsaCamera", "camera open failed", e);   // 2026-12-14 [T33] 영문 예외는 로그에만
            fail("카메라를 열지 못했습니다. 다른 카메라 앱을 닫고 다시 눌러 주세요.");
            return;
        }
        final CameraInfo info = camera.getCameraInfo();
        boolean flash = info.hasFlashUnit();
        if (flash) camera.getCameraControl().enableTorch(flashMode == FLASH_TORCH);
        updateFlashButton();
        torchButton.setVisibility(flash && reviewBar.getVisibility() != View.VISIBLE ? View.VISIBLE : View.GONE);
        camMin = 1f;
        camMax = 1f;
        readRange(info, info.getZoomState().getValue());
        if (zoomLive != null) zoomLive.removeObservers(this);
        zoomLive = info.getZoomState();
        zoomLive.observe(this, z -> {
            if (camera == null || camera.getCameraInfo() != info) return;
            readRange(info, z);
        });
        if (lens != mainLens) {
            // 걸리긴 했는데 화면이 안 나오는 렌즈(제조사가 막아 둔 경우)는 빼고 기본 렌즈로 돌아간다
            final Lens watched = lens;
            handler.postAtTime(() -> {
                if (lens != watched || isFinishing()) return;
                if (previewView.getPreviewStreamState().getValue() != PreviewView.StreamState.STREAMING) dropLens(watched);
            }, WATCHDOG, SystemClock.uptimeMillis() + LENS_WATCHDOG_MS);
        }
        resetFocusToCenter();
        applyZoom();
        if (nightButton != null) nightButton.setText(nightText());
        syncDetailButton();
    }

    /**
     * 기본은 화질 우선(기기가 주는 가장 좋은 처리 — 색·노이즈·선명도). 설정에서 「속도 우선」을 고르면 처리를 줄여
     * 빨리 찍는다(색이 옅고 거칠어질 수 있음). 2026-11-10: 지연 없는 촬영(ZSL)은 미리보기 화면을 그대로 써서
     * 색감이 눈에 띄게 나빠져 뺐다.
     */
    private int captureMode() {
        return fastCapture ? ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY : ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY;
    }

    /** 칸을 누르면 버튼을 기다리고, 기다리는 중에 같은 칸을 다시 누르면 그 지정을 지운다. */
    private void toggleLearn(int target) {
        if (learnTarget == target) {
            learnTarget = LEARN_NONE;
            assignKey(target, KeyEvent.KEYCODE_UNKNOWN);
        } else {
            learnTarget = target;
        }
        updateKeyButtons();
    }

    private void assignKey(int target, int keyCode) {
        // 한 키는 한 가지 일만: 다른 칸에 같은 키가 있으면 거기서는 뺀다
        if (keyCode != KeyEvent.KEYCODE_UNKNOWN) {
            if (remoteKey == keyCode) remoteKey = KeyEvent.KEYCODE_UNKNOWN;
            if (zoomInKey == keyCode) zoomInKey = KeyEvent.KEYCODE_UNKNOWN;
            if (zoomOutKey == keyCode) zoomOutKey = KeyEvent.KEYCODE_UNKNOWN;
        }
        if (target == LEARN_SHUTTER) remoteKey = keyCode;
        else if (target == LEARN_ZOOM_IN) zoomInKey = keyCode;
        else if (target == LEARN_ZOOM_OUT) zoomOutKey = keyCode;
        prefs().edit().putInt(KEY_REMOTE, remoteKey).putInt(KEY_ZOOM_IN, zoomInKey).putInt(KEY_ZOOM_OUT, zoomOutKey).apply();
    }

    private String keyText(String label, int target, int keyCode, String none) {
        if (learnTarget == target) return label + ": 버튼을 누르세요…";
        if (keyCode == KeyEvent.KEYCODE_UNKNOWN) return label + ": " + none;
        return label + ": " + KeyEvent.keyCodeToString(keyCode).replace("KEYCODE_", "");
    }

    private void updateKeyButtons() {
        remoteButton.setText(keyText("촬영 버튼", LEARN_SHUTTER, remoteKey, "기본"));
        zoomOutButton.setText(keyText("줌아웃", LEARN_ZOOM_OUT, zoomOutKey, "없음"));
        zoomInButton.setText(keyText("줌인", LEARN_ZOOM_IN, zoomInKey, "없음"));
    }

    /** 버튼 한 번에 한 단계: 넓은 쪽 1.0 → 0.8 → 0.6 → 0.5, 망원 쪽 1.33배씩. */
    private void stepZoom(boolean in) {
        if (camera == null || settingsMode || reviewBar.getVisibility() == View.VISIBLE) return;
        float next;
        if (in) {
            if (zoom < 0.999f) {
                next = 1f;
                for (float w : WIDE_STEPS) {
                    if (w > zoom + 0.01f) { next = w; break; }
                }
            } else {
                int n = (int) Math.floor(Math.log(zoom) / Math.log(ZOOM_STEP) + 0.02) + 1;
                next = (float) Math.pow(ZOOM_STEP, n);
            }
        } else {
            if (zoom > 1.001f) {
                int n = (int) Math.ceil(Math.log(zoom) / Math.log(ZOOM_STEP) - 0.02) - 1;
                next = (float) Math.pow(ZOOM_STEP, Math.max(0, n));
            } else {
                next = zoom;
                for (int i = WIDE_STEPS.length - 1; i >= 0; i--) {
                    if (WIDE_STEPS[i] < zoom - 0.01f) { next = WIDE_STEPS[i]; break; }
                }
            }
        }
        setZoom(next);
        handler.removeCallbacks(switchLensTask); // 단계 줌은 기다리지 않고 바로 렌즈를 바꾼다
        switchLensNow();
    }

    private String captureModeText() {
        return fastCapture ? "촬영 방식: 속도 우선" : "촬영 방식: 화질 우선";
    }

    private String nightText() {
        if (!deviceNight) return "어두운 곳: 기기 처리 끔";
        if (extMode == ExtensionMode.AUTO) return "어두운 곳: 기기 자동 처리";
        if (extMode == ExtensionMode.NIGHT) return "어두운 곳: 기기 야간 모드";
        if (extMgr == null || extBroken) return "어두운 곳: 이 기기 미지원";
        return lens == mainLens ? "어두운 곳: 이 기기 미지원" : "어두운 곳: 기본 렌즈에서만";
    }

    /** 기본 렌즈에서 쓸 기기 확장: AUTO(밝기에 맞춰 기기가 고름) → NIGHT. 없으면 -1. 다른 렌즈는 확장 없이. */
    private int pickExtension(CameraSelector selector) {
        if (!deviceNight || extBroken || extMgr == null || lens != mainLens || lens.physicalId != null) return -1;
        try {
            if (extMgr.isExtensionAvailable(selector, ExtensionMode.AUTO)) return ExtensionMode.AUTO;
            if (extMgr.isExtensionAvailable(selector, ExtensionMode.NIGHT)) return ExtensionMode.NIGHT;
        } catch (Throwable ignored) { }
        return -1;
    }

    private String detailText() {
        String base = detailFirst ? "노이즈 제거: 약하게(선명)" : "노이즈 제거: 기기 기본";
        // 2026-12-14 [U41] 기기 확장(extMode >= 0)이 걸리면 기기가 노이즈 처리를 맡는다 — 설정이 쉬는 것을 알린다
        return extMode >= 0 ? "노이즈 제거: 야간 처리가 맡음" : base;
    }

    private void syncDetailButton() {
        if (detailButton == null) return;
        detailButton.setText(detailText());
        detailButton.setAlpha(extMode >= 0 ? 0.6f : 1f);
    }

    private void dropLens(Lens l) {
        l.bad = true;
        Toast.makeText(this, ratioText(l.ratio) + " 렌즈는 이 앱에서 열리지 않아 기본 렌즈로 찍습니다", Toast.LENGTH_SHORT).show();
        lens = targetLens();
        bind();
        rebuildZoomUi();
    }

    @RequiresApi(28)
    @OptIn(markerClass = ExperimentalCamera2Interop.class)
    private static void usePhysicalLens(Preview.Builder pb, ImageCapture.Builder ib, String physicalId) {
        new Camera2Interop.Extender<>(pb).setPhysicalCameraId(physicalId);
        new Camera2Interop.Extender<>(ib).setPhysicalCameraId(physicalId);
    }

    /**
     * 2026-12-14: 어두운 곳에서 확인 화면 사진이 미리보기보다 젤처럼 뭉개졌다. 노이즈 제거 약하게를
     * Camera2CameraControl(미리보기 반복 요청)로만 걸어, 기기에 따라 사진 한 장 촬영 요청에는 안 실리고
     * 기기 기본(가장 센 노이즈 제거)이 그대로 걸렸다. 촬영 요청 자체에도 직접 건다. 가장자리 선명화는 고화질.
     */
    @OptIn(markerClass = ExperimentalCamera2Interop.class)
    private void lightenStillNoise(ImageCapture.Builder ib, CameraSelector selector) {
        try {
            List<CameraInfo> infos = selector.filter(provider.getAvailableCameraInfos());
            if (infos.isEmpty()) return;
            Camera2CameraInfo c2 = Camera2CameraInfo.from(infos.get(0));
            Camera2Interop.Extender<ImageCapture> ext = new Camera2Interop.Extender<>(ib);
            int nr = lightNoiseReduction(c2.getCameraCharacteristic(
                CameraCharacteristics.NOISE_REDUCTION_AVAILABLE_NOISE_REDUCTION_MODES));
            if (nr >= 0) ext.setCaptureRequestOption(CaptureRequest.NOISE_REDUCTION_MODE, nr);
            int[] edges = c2.getCameraCharacteristic(CameraCharacteristics.EDGE_AVAILABLE_EDGE_MODES);
            if (edges != null) {
                for (int m : edges) {
                    if (m == CaptureRequest.EDGE_MODE_HIGH_QUALITY) {
                        ext.setCaptureRequestOption(CaptureRequest.EDGE_MODE, m);
                        break;
                    }
                }
            }
        } catch (Throwable ignored) { /* 못 걸면 기기 기본 */ }
    }

    /** 걸린 렌즈의 줌 범위를 읽는다. 처음 기본 렌즈 범위를 알게 되면 다른 렌즈를 찾고 줌 버튼을 만든다. */
    private void readRange(CameraInfo info, ZoomState z) {
        if (z == null) return;
        boolean changed = Math.abs(camMin - z.getMinZoomRatio()) > 0.001f || Math.abs(camMax - z.getMaxZoomRatio()) > 0.001f;
        camMin = z.getMinZoomRatio();
        camMax = z.getMaxZoomRatio();
        if (lens == mainLens && !mainRangeKnown) {
            mainRangeKnown = true;
            mainMin = camMin;
            mainMax = camMax;
            findLenses(info);
            rebuildZoomUi();
            applyZoom();
        } else if (changed) {
            applyZoom();
        }
    }

    /** 초광각·망원·잠망경 렌즈 찾기: (가) 따로 열리는 뒤쪽 카메라 (나) 기본 카메라에 묶인 물리 렌즈. */
    @OptIn(markerClass = ExperimentalCamera2Interop.class)
    private void findLenses(CameraInfo mainInfo) {
        try {
            CameraManager cm = (CameraManager) getSystemService(CAMERA_SERVICE);
            String mainId = Camera2CameraInfo.from(mainInfo).getCameraId();
            CameraCharacteristics mainCh = cm.getCameraCharacteristics(mainId);
            float mainView = viewFactor(mainCh);
            if (mainView <= 0f) return;
            for (CameraInfo ci : provider.getAvailableCameraInfos()) {
                try {
                    String id = Camera2CameraInfo.from(ci).getCameraId();
                    if (id.equals(mainId)) continue;
                    CameraCharacteristics ch = cm.getCameraCharacteristics(id);
                    Integer facing = ch.get(CameraCharacteristics.LENS_FACING);
                    if (facing == null || facing != CameraCharacteristics.LENS_FACING_BACK) continue;
                    addLens(viewFactor(ch) / mainView, ci.getCameraSelector(), null);
                } catch (Throwable ignored) { /* 이 카메라는 건너뜀 */ }
            }
            if (Build.VERSION.SDK_INT >= 28) {
                for (String pid : mainCh.getPhysicalCameraIds()) {
                    try {
                        addLens(viewFactor(cm.getCameraCharacteristics(pid)) / mainView, null, pid);
                    } catch (Throwable ignored) { /* 이 렌즈는 건너뜀 */ }
                }
            }
            Collections.sort(lenses, (a, b) -> Float.compare(a.ratio, b.ratio));
        } catch (Throwable ignored) { /* 못 찾으면 기본 렌즈만 */ }
    }

    private void addLens(float rawRatio, CameraSelector selector, String physicalId) {
        if (!(rawRatio > 0.3f) || rawRatio > MAX_ZOOM) return;
        if (rawRatio > 0.85f && rawRatio < 1.3f) return;     // 기본 렌즈와 같은 화각
        if (rawRatio < 1f && mainMin < 0.95f) return;        // 초광각은 기본 카메라 줌으로 이미 됨
        float ratio = snapRatio(rawRatio);
        for (Lens l : lenses) {
            if (Math.abs(l.ratio - ratio) / l.ratio < 0.12f) return; // 같은 렌즈를 두 경로로 찾음
        }
        Lens l = new Lens();
        l.ratio = ratio;
        l.selector = selector;
        l.physicalId = physicalId;
        lenses.add(l);
    }

    /** 2.9 → 3, 9.6 → 10, 0.58 → 0.6 처럼 표기 배율로 맞춘다. */
    private static float snapRatio(float r) {
        if (r >= 1.5f && Math.abs(r - Math.round(r)) / r < 0.12f) return Math.round(r);
        return Math.max(0.4f, Math.round(r * 10f) / 10f);
    }

    /** 초점거리 ÷ 센서 너비 — 작을수록 넓게 찍힌다. */
    private static float viewFactor(CameraCharacteristics ch) {
        float[] f = ch.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
        SizeF size = ch.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE);
        if (f == null || f.length == 0 || size == null || size.getWidth() <= 0f) return 0f;
        return f[0] / size.getWidth();
    }

    private float minZoom() {
        if (mainMin < 0.95f) return mainMin;
        float min = 1f;
        for (Lens l : lenses) if (!l.bad && l.ratio < min) min = l.ratio;
        return min;
    }

    /**
     * 지금 배율에 쓸 렌즈: 배율 이하에서 가장 망원인 렌즈.
     * 2026-11-10 기본 카메라 줌 범위 안의 렌즈는 앱이 걸지 않는다 — 다시 걸면 카메라를 닫았다 열어 깜빡이고,
     * setZoomRatio 만 주면 기기가 화각·노출을 맞춰 끊김 없이 넘긴다. 범위 밖 렌즈만 따로 건다.
     */
    private Lens targetLens() {
        Lens pick = null;
        for (Lens l : lenses) {
            if (l.bad) continue;
            if (l != mainLens && l.ratio >= mainMin - 0.001f && l.ratio <= mainMax + 0.001f) continue;
            if (l.ratio <= zoom + 0.001f && (pick == null || l.ratio > pick.ratio)) pick = l;
        }
        return pick != null ? pick : mainLens;
    }

    /** 렌즈를 바꾸기 직전 화면을 붙잡아 둔다. */
    private void freezeFrame() {
        try {
            Bitmap b = previewView.getBitmap();
            if (b == null) return;
            freezeView.animate().cancel();
            freezeFading = false;
            freezeView.setImageBitmap(b);
            if (freezeBitmap != null) freezeBitmap.recycle();
            freezeBitmap = b;
            freezeZoom = zoom;
            freezeScale = previewView.getScaleX();
            freezeView.setScaleX(freezeScale);
            freezeView.setScaleY(freezeScale);
            freezeView.setAlpha(1f);
            freezeView.setVisibility(View.VISIBLE);
            handler.removeCallbacks(releaseFreezeTask);
            handler.postDelayed(releaseFreezeTask, 2500); // 새 화면 신호가 안 와도 풀리게
        } catch (Throwable ignored) { /* 못 붙잡으면 그냥 바꾼다 */ }
    }

    /** 새 렌즈 화면이 나오기 시작하면 붙잡아 둔 화면을 서서히 걷는다. */
    private void releaseFreeze() {
        if (freezeView.getVisibility() != View.VISIBLE || freezeFading) return;
        freezeFading = true;
        handler.removeCallbacks(releaseFreezeTask);
        freezeView.animate().alpha(0f).setStartDelay(100).setDuration(200).withEndAction(() -> {
            freezeView.setVisibility(View.GONE);
            freezeView.setImageDrawable(null);
            if (freezeBitmap != null) { freezeBitmap.recycle(); freezeBitmap = null; }
            freezeFading = false;
        }).start();
    }

    private void switchLensNow() {
        switchPending = false;
        if (provider == null || isFinishing()) return;
        Lens t = targetLens();
        if (t == lens) return;
        freezeFrame();
        lens = t;
        bind();
    }

    private void setZoom(float ratio) {
        if (camera == null) return;
        zoom = ratio;
        applyZoom();
    }

    /** zoom 값을 렌즈 선택 + 기기 줌 + 가운데 자르기로 나눠 건다. */
    private void applyZoom() {
        if (camera == null) return;
        zoom = Math.max(minZoom(), Math.min(MAX_ZOOM, zoom));
        // 렌즈 바꾸기는 잠깐 미뤄서, 줌 막대를 끄는 동안 경계를 지날 때마다 멈칫하지 않게 한다
        Lens target = targetLens();
        if (target == lens) {
            handler.removeCallbacks(switchLensTask);
            switchPending = false;
        } else if (!switchPending) {
            // 줌 막대를 쥐고 있는 중에도 그 배율의 렌즈로 바로 바꾼다. 이미 예약돼 있으면 미루지 않는다
            // (끄는 동안 계속 들어오는 줌 변경이 예약을 뒤로 밀면 손을 뗄 때까지 안 바뀐다).
            switchPending = true;
            handler.postDelayed(switchLensTask, target.ratio < lens.ratio ? LENS_SWITCH_WIDER_MS : LENS_SWITCH_DELAY_MS);
        }
        float want = zoom / lens.ratio;
        // 물리 렌즈는 기기 줌을 건드리지 않고(1배) 나머지는 잘라서 맞춘다
        float cam = lens.physicalId != null
            ? Math.max(camMin, Math.min(camMax, 1f))
            : Math.max(camMin, Math.min(camMax, want));
        extraCrop = Math.max(1f, want / cam);
        camera.getCameraControl().setZoomRatio(cam);
        previewView.setScaleX(extraCrop);
        previewView.setScaleY(extraCrop);
        if (freezeView.getVisibility() == View.VISIBLE) {
            // 붙잡아 둔 화면도 줌에 맞춰 키워서 손을 따라오게 한다
            float fs = freezeScale * zoom / Math.max(0.01f, freezeZoom);
            freezeView.setScaleX(fs);
            freezeView.setScaleY(fs);
        }
        updateZoomUi();
    }

    /** 배율 버튼 표시: 지금 배율이 속한 구간의 버튼만 노란 글자로 실제 배율을 보여 준다. */
    private void updateZoomUi() {
        zoomSlider.invalidate();
        int active = zoomChips.isEmpty() ? -1 : 0;
        for (int i = 0; i < zoomChipValues.size(); i++) {
            if (zoomChipValues.get(i) <= zoom + 0.02f) active = i;
        }
        for (int i = 0; i < zoomChips.size(); i++) {
            TextView chip = zoomChips.get(i);
            boolean on = i == active;
            String text = ratioText(on ? zoom : zoomChipValues.get(i));
            if (!text.contentEquals(chip.getText())) chip.setText(text);
        }
        if (active == activeChip) return;
        activeChip = active;
        for (int i = 0; i < zoomChips.size(); i++) {
            TextView chip = zoomChips.get(i);
            boolean on = i == active;
            if (on) {
                GradientDrawable bg = new GradientDrawable();
                bg.setShape(GradientDrawable.OVAL);
                bg.setColor(Color.argb(150, 0, 0, 0));
                chip.setBackground(bg);
            } else {
                chip.setBackground(null);
            }
            chip.setTextColor(on ? ACCENT : Color.argb(225, 255, 255, 255));
            chip.setScaleX(on ? 1.14f : 1f);
            chip.setScaleY(on ? 1.14f : 1f);
        }
    }

    /** 배율 버튼: 가장 넓은 배율 + 렌즈 배율 + 1·2·5·10·15 (많으면 2, 5 순으로 뺀다). */
    private void rebuildZoomUi() {
        List<Float> values = new ArrayList<>();
        float min = minZoom();
        if (min < 0.95f) values.add(min);
        for (Lens l : lenses) if (!l.bad && l.ratio >= 1f) addValue(values, l.ratio);
        for (float s : ZOOM_STEPS) addValue(values, s);
        Collections.sort(values);
        float[] drop = { 2f, 5f };
        for (float d : drop) {
            if (values.size() <= MAX_CHIPS) break;
            boolean isLens = false;
            for (Lens l : lenses) if (!l.bad && Math.abs(l.ratio - d) < 0.05f) isLens = true;
            if (!isLens) values.remove(Float.valueOf(d));
        }
        zoomRow.removeAllViews();
        zoomChips.clear();
        zoomChipValues.clear();
        for (float v : values) addZoomChip(v);
        applyUiRotation();
        activeChip = -2;
        updateZoomUi();
    }

    private static void addValue(List<Float> values, float v) {
        for (float x : values) if (Math.abs(x - v) < 0.05f) return;
        values.add(v);
    }

    private void addZoomChip(float value) {
        TextView chip = new TextView(this);
        chip.setText(ratioText(value));
        chip.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 12);
        chip.setTypeface(Typeface.DEFAULT_BOLD);
        chip.setTextColor(Color.argb(225, 255, 255, 255));
        chip.setGravity(Gravity.CENTER);
        chip.setOnClickListener(v -> {
            setZoom(value);
            handler.removeCallbacks(switchLensTask); // 배율 버튼은 기다리지 않고 바로 렌즈를 바꾼다
            switchLensNow();
        });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(40), dp(40));
        lp.leftMargin = dp(2);
        lp.rightMargin = dp(2);
        zoomRow.addView(chip, lp);
        zoomChips.add(chip);
        zoomChipValues.add(value);
    }

    /** 줌 막대: 끌면 배율이 부드럽게 바뀐다(한쪽 끝 = 가장 넓게, 반대쪽 끝 = 15배, 배수 간격이 고르게). */
    private class ZoomSlider extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);

        ZoomSlider() {
            super(CustomCameraActivity.this);
            setContentDescription("줌 막대");
        }

        private float pad() { return dp(16); }

        private float xOf(float ratio) {
            float min = minZoom();
            float t = (float) (Math.log(ratio / min) / Math.log(MAX_ZOOM / min));
            return pad() + Math.max(0f, Math.min(1f, t)) * (getWidth() - 2 * pad());
        }

        @Override
        protected void onDraw(@NonNull Canvas c) {
            // 눈금자: 잔눈금 + 배율 버튼 자리의 큰 눈금·숫자 + 지금 배율의 노란 바늘
            float y = dp(16);
            float left = pad();
            float right = getWidth() - pad();
            paint.clearShadowLayer();
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeWidth(Math.max(2f, dp(1)));
            paint.setColor(Color.argb(105, 255, 255, 255));
            int n = 40;
            for (int i = 0; i <= n; i++) {
                float x = left + (right - left) * i / n;
                c.drawLine(x, y, x, y + dp(6), paint);
            }
            paint.setTextAlign(Paint.Align.CENTER);
            paint.setTextSize(dp(10));
            for (float m : zoomChipValues) {
                float x = xOf(m);
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeWidth(dp(2));
                paint.setColor(Color.WHITE);
                c.drawLine(x, y - dp(2), x, y + dp(10), paint);
                paint.setStyle(Paint.Style.FILL);
                paint.setColor(Color.argb(200, 255, 255, 255));
                float ly = y + dp(27);
                c.save();
                c.rotate(uiAngle(), x, ly);
                c.drawText(ratioText(m), x, ly + dp(4), paint);
                c.restore();
            }
            float x = xOf(zoom);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(dp(3));
            paint.setColor(ACCENT);
            c.drawLine(x, y - dp(7), x, y + dp(13), paint);
            paint.setStyle(Paint.Style.FILL);
            c.drawCircle(x, y - dp(10), dp(4), paint);
        }

        @SuppressLint("ClickableViewAccessibility")
        @Override
        public boolean onTouchEvent(MotionEvent e) {
            int a = e.getActionMasked();
            if (a == MotionEvent.ACTION_DOWN || a == MotionEvent.ACTION_MOVE) {
                if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(true);
                float w = getWidth() - 2 * pad();
                if (w <= 0) return true;
                float t = Math.max(0f, Math.min(1f, (e.getX() - pad()) / w));
                float min = minZoom();
                setZoom((float) (min * Math.pow(MAX_ZOOM / min, t)));
            }
            return true;
        }
    }

    private static String ratioText(float r) {
        float rounded = Math.round(r * 10f) / 10f;
        if (Math.abs(rounded - Math.round(rounded)) < 0.05f) return Math.round(rounded) + "x";
        return String.format(Locale.US, "%.1fx", rounded);
    }

    /** 누른 자리에 초점·노출을 잡고 그대로 둔다(다시 찍기·렌즈 바꿈 전까지). */
    private void focusAt(float x, float y) {
        if (camera == null) return;
        try {
            setCenterAfRegion(false); // 중앙 고정 영역을 풀어야 누른 자리가 먹는다
            MeteringPoint p = previewView.getMeteringPointFactory().createPoint(x, y);
            camera.getCameraControl().startFocusAndMetering(new FocusMeteringAction.Builder(p).disableAutoCancel().build());
            focusTapped = true;
            // 미리보기는 가운데를 기준으로 extraCrop 만큼 커져 있다
            float w = previewView.getWidth();
            float h = previewView.getHeight();
            float px = previewBox.getLeft() + w / 2f + (x - w / 2f) * extraCrop;
            float py = previewBox.getTop() + h / 2f + (y - h / 2f) * extraCrop;
            focusRingBg.setStroke(Math.max(2, dp(1)), ACCENT);
            focusRing.setX(px - focusRing.getWidth() / 2f);
            focusRing.setY(py - focusRing.getHeight() / 2f);
            focusRing.setAlpha(1f);
            focusRing.animate().cancel();
            focusRing.setScaleX(1.4f);
            focusRing.setScaleY(1.4f);
            focusRing.animate().scaleX(1f).scaleY(1f).setDuration(180).start();
        } catch (Exception ignored) { /* 초점을 못 맞추는 기기는 그대로 둔다 */ }
    }

    /** 초점 기준을 화면 정중앙으로 되돌린다(계속 맞추는 초점 + 중앙 영역). */
    private void resetFocusToCenter() {
        focusTapped = false;
        focusRing.setAlpha(0.6f);
        focusRingBg.setStroke(Math.max(2, dp(1)), Color.argb(170, 255, 255, 255));
        centerFocusRing();
        if (camera == null) return;
        try { camera.getCameraControl().cancelFocusAndMetering(); } catch (Exception ignored) { }
        setCenterAfRegion(true);
    }

    private void centerFocusRing() {
        if (previewView.getWidth() <= 0) return;
        focusRing.setX(previewBox.getLeft() + previewView.getWidth() / 2f - dp(36));
        focusRing.setY(previewBox.getTop() + previewView.getHeight() / 2f - dp(36));
    }

    /** 계속 맞추는 초점이 볼 영역을 센서 정중앙(가로·세로 1/5)으로 건다 / 푼다. */
    private void setCenterAfRegion(boolean on) {
        centerAf = on;
        applyRequestOptions();
    }

    /**
     * 카메라 요청 옵션(미리보기·촬영 공통)을 한 번에 다시 건다: 중앙 초점 영역 + 노이즈 제거 세기.
     * 2026-11-16: 「화질 우선」 촬영은 기기가 노이즈 제거를 가장 세게(HIGH_QUALITY) 걸어, 실내처럼 어두운 곳에서
     * 콘크리트 결·가는 균열·글자가 물감처럼 뭉개졌다. 순정 카메라 앱은 여러 장을 합쳐 노이즈를 지우지만
     * 이 화면은 한 장만 받으므로, 기본은 노이즈 제거를 최소(MINIMAL, 없으면 FAST)로 낮춘다. 설정에서 되돌릴 수 있다.
     */
    @OptIn(markerClass = ExperimentalCamera2Interop.class)
    private void applyRequestOptions() {
        if (camera == null) return;
        try {
            Camera2CameraControl c2 = Camera2CameraControl.from(camera.getCameraControl());
            Camera2CameraInfo info = Camera2CameraInfo.from(camera.getCameraInfo());
            CaptureRequestOptions.Builder b = new CaptureRequestOptions.Builder();
            boolean any = false;
            if (centerAf) {
                Rect active = info.getCameraCharacteristic(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);
                Integer maxAf = info.getCameraCharacteristic(CameraCharacteristics.CONTROL_MAX_REGIONS_AF);
                if (active != null && maxAf != null && maxAf >= 1) { // 영역을 못 거는 기기: 기기 기본(보통 중앙)
                    int w = active.width() / 5;
                    int h = active.height() / 5;
                    MeteringRectangle center = new MeteringRectangle(
                        (active.width() - w) / 2, (active.height() - h) / 2, w, h, MeteringRectangle.METERING_WEIGHT_MAX);
                    b.setCaptureRequestOption(CaptureRequest.CONTROL_AF_REGIONS, new MeteringRectangle[] { center });
                    any = true;
                }
            }
            if (detailFirst && extMode < 0) {
                int nr = lightNoiseReduction(info.getCameraCharacteristic(
                    CameraCharacteristics.NOISE_REDUCTION_AVAILABLE_NOISE_REDUCTION_MODES));
                if (nr >= 0) {
                    b.setCaptureRequestOption(CaptureRequest.NOISE_REDUCTION_MODE, nr);
                    any = true;
                }
            }
            if (any) c2.setCaptureRequestOptions(b.build());
            else c2.clearCaptureRequestOptions();
        } catch (Throwable ignored) { /* 못 걸면 기기 기본 */ }
    }

    /** 기기가 지원하는 것 중 가장 약한(꺼짐은 빼고) 노이즈 제거. 없으면 -1(기기 기본 그대로). */
    private static int lightNoiseReduction(int[] modes) {
        if (modes == null) return -1;
        boolean minimal = false, fast = false;
        for (int m : modes) {
            if (m == CaptureRequest.NOISE_REDUCTION_MODE_MINIMAL) minimal = true;
            else if (m == CaptureRequest.NOISE_REDUCTION_MODE_FAST) fast = true;
        }
        return minimal ? CaptureRequest.NOISE_REDUCTION_MODE_MINIMAL
            : fast ? CaptureRequest.NOISE_REDUCTION_MODE_FAST : -1;
    }

    private void updateFlashButton() {
        torchButton.setKind(flashIcon());
        torchButton.setTint(flashMode == FLASH_OFF ? Color.WHITE : ACCENT);
    }

    private int flashIcon() {
        return flashMode == FLASH_ON ? ICON_BOLT : flashMode == FLASH_AUTO ? ICON_BOLT_A
            : flashMode == FLASH_TORCH ? ICON_TORCH : ICON_BOLT_SLASH;
    }

    /** 찍는 순간 터지는 플래시 설정(손전등일 때는 이미 켜져 있으므로 끔). */
    private int captureFlashMode() {
        return flashMode == FLASH_ON ? ImageCapture.FLASH_MODE_ON
            : flashMode == FLASH_AUTO ? ImageCapture.FLASH_MODE_AUTO : ImageCapture.FLASH_MODE_OFF;
    }

    /** 끔 → 켬 → 자동 → 손전등 → 끔. */
    private void cycleFlash() {
        flashMode = (flashMode + 1) % 4;
        // 손전등은 기억하지 않는다(다음에 열자마자 불이 켜지지 않게)
        prefs().edit().putInt(KEY_FLASH, flashMode == FLASH_TORCH ? FLASH_OFF : flashMode).apply();
        if (imageCapture != null) imageCapture.setFlashMode(captureFlashMode());
        if (camera != null && camera.getCameraInfo().hasFlashUnit()) {
            camera.getCameraControl().enableTorch(flashMode == FLASH_TORCH);
        }
        updateFlashButton();
    }

    /** 선 아이콘 버튼. 24칸 격자에 그린다. 바탕: 없음(위쪽) / 반투명 원(다시 찍기) / 흰 원(확인). */
    private class IconView extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path path = new Path();
        private final RectF arc = new RectF(5f, 5f, 19f, 19f);
        private int kind;
        private int tint;

        IconView(int kind, String description, int style) {
            super(CustomCameraActivity.this);
            this.kind = kind;
            this.tint = style == STYLE_SOLID ? 0xFF111111 : Color.WHITE;
            setContentDescription(description);
            if (style != STYLE_PLAIN) {
                GradientDrawable bg = new GradientDrawable();
                bg.setShape(GradientDrawable.OVAL);
                bg.setColor(style == STYLE_SOLID ? Color.WHITE : Color.argb(110, 0, 0, 0));
                if (style == STYLE_GHOST) bg.setStroke(Math.max(2, dp(1)), Color.argb(120, 255, 255, 255));
                setBackground(bg);
            }
        }

        void setKind(int k) {
            if (k == kind) return;
            kind = k;
            invalidate();
        }

        void setTint(int color) {
            if (color == tint) return;
            tint = color;
            invalidate();
        }

        private void bolt(float dx) {
            path.reset();
            path.moveTo(7.5f + dx, 2.5f);
            path.lineTo(7.5f + dx, 13);
            path.lineTo(10.5f + dx, 13);
            path.lineTo(10.5f + dx, 21.5f);
            path.lineTo(16.5f + dx, 10.5f);
            path.lineTo(13 + dx, 10.5f);
            path.lineTo(16.5f + dx, 2.5f);
            path.close();
        }

        @Override
        protected void onDraw(@NonNull Canvas c) {
            float u = Math.min(getWidth() * 0.5f, dp(30)) / 24f;
            c.save();
            c.translate((getWidth() - 24 * u) / 2f, (getHeight() - 24 * u) / 2f);
            c.scale(u, u);
            paint.setColor(tint);
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
            switch (kind) {
                case ICON_CLOSE:
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(2f);
                    c.drawLine(6, 6, 18, 18, paint);
                    c.drawLine(18, 6, 6, 18, paint);
                    break;
                case ICON_GEAR:
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeCap(Paint.Cap.BUTT);
                    paint.setStrokeWidth(2.8f);
                    for (int i = 0; i < 8; i++) {
                        c.save();
                        c.rotate(i * 45f, 12, 12);
                        c.drawLine(12, 2.2f, 12, 5f, paint);
                        c.restore();
                    }
                    paint.setStrokeWidth(1.9f);
                    c.drawCircle(12, 12, 6.6f, paint);
                    paint.setStrokeWidth(1.7f);
                    c.drawCircle(12, 12, 2.5f, paint);
                    break;
                case ICON_CHECK:
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(2.6f);
                    path.reset();
                    path.moveTo(5.5f, 12.5f);
                    path.lineTo(10f, 17f);
                    path.lineTo(18.5f, 7.5f);
                    c.drawPath(path, paint);
                    break;
                case ICON_RETRY:
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(2.1f);
                    c.drawArc(arc, -40f, 300f, false, paint);
                    paint.setStyle(Paint.Style.FILL);
                    path.reset();
                    path.moveTo(16.2f, 5.6f);
                    path.lineTo(20.4f, 7.0f);
                    path.lineTo(16.6f, 10.4f);
                    path.close();
                    c.drawPath(path, paint);
                    break;
                case ICON_TORCH:
                    paint.setStyle(Paint.Style.FILL);
                    path.reset();
                    path.moveTo(7, 2.5f);
                    path.lineTo(17, 2.5f);
                    path.lineTo(17, 6);
                    path.lineTo(14.6f, 10);
                    path.lineTo(14.6f, 21.5f);
                    path.lineTo(9.4f, 21.5f);
                    path.lineTo(9.4f, 10);
                    path.lineTo(7, 6);
                    path.close();
                    c.drawPath(path, paint);
                    paint.setColor(0xFF000000);
                    c.drawCircle(12, 14.5f, 1.4f, paint);
                    c.drawRect(7, 4.9f, 17, 5.9f, paint);
                    break;
                case ICON_BOLT_A:
                    paint.setStyle(Paint.Style.FILL);
                    bolt(-4);
                    c.drawPath(path, paint);
                    paint.setTypeface(Typeface.DEFAULT_BOLD);
                    paint.setTextAlign(Paint.Align.CENTER);
                    paint.setTextSize(11f);
                    c.drawText("A", 18.5f, 12.5f, paint);
                    break;
                case ICON_BOLT_SLASH:
                    paint.setStyle(Paint.Style.FILL);
                    bolt(0);
                    c.drawPath(path, paint);
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(4.4f);
                    paint.setColor(0xFF000000);
                    c.drawLine(4.5f, 3.5f, 19.5f, 20.5f, paint);
                    paint.setStrokeWidth(1.9f);
                    paint.setColor(tint);
                    c.drawLine(4.5f, 3.5f, 19.5f, 20.5f, paint);
                    break;
                default: // ICON_BOLT
                    paint.setStyle(Paint.Style.FILL);
                    bolt(0);
                    c.drawPath(path, paint);
                    break;
            }
            c.restore();
        }
    }

    /** 촬영 버튼: 흰 고리 + 흰 원. 누르면 안쪽 원이 줄고, 설정 창에서 옮길 수 있을 때는 고리가 노랗다. */
    private class ShutterView extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private boolean movable;
        private boolean pressedLook;

        ShutterView() {
            super(CustomCameraActivity.this);
        }

        void setMovable(boolean on) {
            movable = on;
            invalidate();
        }

        void setPressedLook(boolean on) {
            if (pressedLook == on) return;
            pressedLook = on;
            invalidate();
        }

        @Override
        protected void onDraw(@NonNull Canvas c) {
            float cx = getWidth() / 2f;
            float cy = getHeight() / 2f;
            float r = Math.min(cx, cy) - dp(5);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(dp(7));
            paint.setColor(Color.argb(50, 0, 0, 0)); // 밝은 화면 위에서도 고리가 보이게 옅은 그림자
            c.drawCircle(cx, cy, r, paint);
            paint.setStrokeWidth(dp(4));
            paint.setColor(movable ? ACCENT : Color.WHITE);
            c.drawCircle(cx, cy, r, paint);
            paint.setStyle(Paint.Style.FILL);
            paint.setColor(Color.WHITE);
            c.drawCircle(cx, cy, r - dp(pressedLook ? 11 : 6), paint);
        }
    }

    // ───────── 촬영 → 확인 ─────────

    private void shoot() {
        if (imageCapture == null || busy || settingsMode || reviewBar.getVisibility() == View.VISIBLE) return;
        busy = true;
        extraCropAtShot = extraCrop;
        // 세로로 세워 찍으면 옆으로 눕지 않게 세로 사진으로 저장한다(경고는 떠 있어도 막지 않는다)
        final boolean upright = portraitHeld;
        final float displayAngle = upright ? (portraitRotation == Surface.ROTATION_180 ? 180f : 0f) : uiAngle();
        // 화면은 세로로 고정이라, 사진 방향은 폰을 든 쪽으로 직접 정한다
        imageCapture.setTargetRotation(upright ? portraitRotation : landRotation);
        shutter.setAlpha(0.4f);
        shotBlink.animate().cancel();
        shotBlink.setAlpha(0.75f);
        shotBlink.animate().alpha(0f).setDuration(220).start();
        shutter.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
        imageCapture.takePicture(io, new ImageCapture.OnImageCapturedCallback() {
            @Override
            public void onCaptureSuccess(@NonNull ImageProxy image) {
                try {
                    int rotation = image.getImageInfo().getRotationDegrees();
                    ByteBuffer buf = image.getPlanes()[0].getBuffer();
                    byte[] bytes = new byte[buf.remaining()];
                    buf.get(bytes);
                    image.close();
                    Bitmap bmp = decode(bytes, rotation);
                    File f = save(bmp);
                    // 확인 화면용: 든 방향에서 바로 보이게 돌린 그림
                    Matrix m = new Matrix();
                    m.postRotate(displayAngle);
                    Bitmap display = Bitmap.createBitmap(bmp, 0, 0, bmp.getWidth(), bmp.getHeight(), m, true);
                    // 2026-12-03 보안 진단 D-4: 파일로 저장했으니 원본 그림은 바로 놓는다(큰 사진에서 원본+확인용 두 장이 동시에 남아 메모리 부족)
                    final Bitmap keep;
                    if (display != bmp) { bmp.recycle(); keep = null; } else { keep = bmp; }
                    runOnUiThread(() -> showReview(keep, display, f));
                } catch (Throwable e) {
                    try { image.close(); } catch (Exception ignored) { }
                    runOnUiThread(() -> shotFailed(e));
                }
            }

            @Override
            public void onError(@NonNull ImageCaptureException e) {
                runOnUiThread(() -> shotFailed(e));
            }
        });
    }

    /** 긴 변을 longEdge 로 줄이고 바로 세운다. */
    private Bitmap decode(byte[] bytes, int rotation) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
        float crop = Math.max(1f, extraCropAtShot);
        int srcLong = Math.round(Math.max(bounds.outWidth, bounds.outHeight) / crop);
        int sample = 1;
        while (srcLong / (sample * 2) >= longEdge) sample *= 2;
        BitmapFactory.Options opt = new BitmapFactory.Options();
        opt.inSampleSize = sample;
        Bitmap raw = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opt);
        if (raw == null) throw new IllegalStateException("사진을 읽지 못했습니다");
        // 렌즈가 못 낸 배율만큼 가운데를 자른다(미리보기와 같은 범위)
        int cw = Math.max(1, Math.round(raw.getWidth() / crop));
        int ch = Math.max(1, Math.round(raw.getHeight() / crop));
        int cx = (raw.getWidth() - cw) / 2;
        int cy = (raw.getHeight() - ch) / 2;
        Matrix m = new Matrix();
        float scale = longEdge / (float) Math.max(cw, ch);
        if (scale < 1f) m.postScale(scale, scale);
        if (rotation != 0) m.postRotate(rotation);
        if (m.isIdentity() && crop <= 1f) return raw;
        Bitmap out = Bitmap.createBitmap(raw, cx, cy, cw, ch, m, true);
        if (out != raw) raw.recycle();
        return out;
    }

    private File save(Bitmap bmp) throws Exception {
        File dir = new File(getCacheDir(), "bsa-camera");
        if (!dir.exists()) dir.mkdirs();
        File f = new File(dir, "CAM_" + System.currentTimeMillis() + ".jpg");
        try (FileOutputStream os = new FileOutputStream(f)) {
            bmp.compress(Bitmap.CompressFormat.JPEG, quality, os);
        }
        return f;
    }

    /** 2026-12-15 [T43] 촬영 실패를 한글로(영문 예외 원문은 로그에만) */
    private static String shotFailText(Throwable e) {
        if (e instanceof OutOfMemoryError) return "촬영하지 못했습니다. 기기 메모리가 부족합니다. 다른 앱을 닫고 다시 찍어 주세요.";
        if (e instanceof java.io.IOException) return "사진을 저장하지 못했습니다. 저장 공간을 확인하고 다시 찍어 주세요.";
        if (e instanceof ImageCaptureException) {
            switch (((ImageCaptureException) e).getImageCaptureError()) {
                case ImageCapture.ERROR_FILE_IO:
                    return "사진을 저장하지 못했습니다. 저장 공간을 확인하고 다시 찍어 주세요.";
                case ImageCapture.ERROR_CAMERA_CLOSED:
                    return "카메라가 닫혀 촬영하지 못했습니다. 카메라를 닫았다가 다시 열어 주세요.";
                case ImageCapture.ERROR_INVALID_CAMERA:
                    return "이 렌즈로 촬영하지 못했습니다. 배율을 바꾸거나 카메라를 다시 열어 주세요.";
                default:
                    break;
            }
        }
        return "촬영하지 못했습니다. 다시 찍어 주세요.";
    }

    private void shotFailed(Throwable e) {
        android.util.Log.w("BsaCamera", "capture failed", e);
        busy = false;
        shutter.setAlpha(1f);
        if (isFinishing() || isDestroyed()) return; // 닫히는 화면에 알림을 띄우면 죽는다
        Toast.makeText(this, shotFailText(e), Toast.LENGTH_SHORT).show();
    }

    private void showReview(Bitmap bmp, Bitmap display, File f) {
        busy = false;
        shutter.setAlpha(1f);
        if (isFinishing() || isDestroyed()) {
            f.delete();
            if (display != null) display.recycle();
            if (bmp != null && bmp != display) bmp.recycle();
            return;
        }
        shotBitmap = bmp;
        shotDisplay = display;
        shotFile = f;
        reviewImage.setImageBitmap(display);
        reviewShownAt = SystemClock.uptimeMillis();
        setReviewMode(true);
    }

    private void setReviewMode(boolean review) {
        int live = review ? View.GONE : View.VISIBLE;
        reviewImage.setVisibility(review ? View.VISIBLE : View.GONE);
        reviewBar.setVisibility(review ? View.VISIBLE : View.GONE);
        shutter.setVisibility(live);
        updatePortraitWarning();
        focusRing.setVisibility(live);
        zoomArea.setVisibility(live);
        settingsButton.setVisibility(live);
        torchButton.setVisibility(!review && camera != null && camera.getCameraInfo().hasFlashUnit() ? View.VISIBLE : View.GONE);
    }

    private void retake() {
        reviewImage.setImageDrawable(null);
        if (shotDisplay != null && shotDisplay != shotBitmap) shotDisplay.recycle();
        shotDisplay = null;
        if (shotBitmap != null) { shotBitmap.recycle(); shotBitmap = null; }
        if (shotFile != null) { shotFile.delete(); shotFile = null; }
        setReviewMode(false);
        resetFocusToCenter(); // 다시 찍을 때 초점 기준은 다시 중앙
    }

    private void confirm() {
        if (shotFile == null || !shotFile.exists()) { retake(); return; }
        Intent data = new Intent();
        data.putExtra(EXTRA_PATH, shotFile.getAbsolutePath());
        shotFile = null; // 넘긴 파일은 지우지 않는다
        setResult(RESULT_OK, data);
        finish();
    }

    private void cancel() {
        setResult(RESULT_CANCELED);
        finish();
    }

    private void fail(String message) {
        Intent data = new Intent();
        data.putExtra(EXTRA_ERROR, message);
        setResult(RESULT_CANCELED, data);
        finish();
    }

    @Override
    public void onBackPressed() {
        if (settingsMode) { setSettingsMode(false); return; }
        if (reviewBar.getVisibility() == View.VISIBLE) { retake(); return; }
        setResult(RESULT_CANCELED);
        super.onBackPressed();
    }

    /**
     * 찍는 키: 음량 버튼 + 블루투스 리모컨. 리모컨은 제품마다 음량 올림·엔터·카메라·재생 키 중 하나를 보낸다.
     */
    private static boolean isShutterKey(int keyCode) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_VOLUME_UP:
            case KeyEvent.KEYCODE_VOLUME_DOWN:
            case KeyEvent.KEYCODE_CAMERA:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_NUMPAD_ENTER:
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_SPACE:
            case KeyEvent.KEYCODE_HEADSETHOOK:
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_MEDIA_PLAY:
            case KeyEvent.KEYCODE_MEDIA_NEXT:
            case KeyEvent.KEYCODE_BUTTON_A:
                return true;
            default:
                return false;
        }
    }

    private boolean inReview() {
        return reviewBar.getVisibility() == View.VISIBLE;
    }

    /** 확인 화면이 뜨자마자 눌린 키(찍을 때 누른 것의 여운·연타)는 받지 않는다. */
    private boolean reviewKeyReady(KeyEvent event) {
        return event.getRepeatCount() == 0 && SystemClock.uptimeMillis() - reviewShownAt > 400;
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (learnTarget != LEARN_NONE && keyCode != KeyEvent.KEYCODE_BACK) {
            // 버튼 지정: 지금 눌린 키를 기다리던 칸에 기억한다
            int target = learnTarget;
            learnTarget = LEARN_NONE;
            assignKey(target, keyCode);
            updateKeyButtons();
            return true;
        }
        if (keyCode != KeyEvent.KEYCODE_UNKNOWN && (keyCode == zoomInKey || keyCode == zoomOutKey)) {
            if (inReview()) {
                if (reviewKeyReady(event)) retake(); // 확인 화면: 줌 키 = 다시 찍기
                return true;
            }
            if (event.getRepeatCount() % 4 == 0) stepZoom(keyCode == zoomInKey); // 누르고 있으면 천천히 이어서
            return true;
        }
        if (isShutterKey(keyCode) || (remoteKey != KeyEvent.KEYCODE_UNKNOWN && keyCode == remoteKey)) {
            if (inReview()) {
                if (reviewKeyReady(event)) confirm(); // 확인 화면: 촬영 키 = 확인
                return true;
            }
            if (event.getRepeatCount() == 0) shoot();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (keyCode != KeyEvent.KEYCODE_UNKNOWN && (keyCode == zoomInKey || keyCode == zoomOutKey)) return true;
        if (isShutterKey(keyCode) || (remoteKey != KeyEvent.KEYCODE_UNKNOWN && keyCode == remoteKey)) return true;
        return super.onKeyUp(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        handler.removeCallbacksAndMessages(null);
        if (shotFile != null) shotFile.delete(); // 확인하지 않고 닫힌 사진
        if (io != null) io.shutdown();
        // 2026-12-03 보안 진단 D-4: 화면을 닫을 때 들고 있던 그림을 모두 놓는다
        if (zoomLive != null) zoomLive.removeObservers(this);
        if (reviewImage != null) reviewImage.setImageDrawable(null);
        if (shotDisplay != null && shotDisplay != shotBitmap) shotDisplay.recycle();
        shotDisplay = null;
        if (shotBitmap != null) { shotBitmap.recycle(); shotBitmap = null; }
        if (freezeView != null) { freezeView.animate().cancel(); freezeView.setImageDrawable(null); }
        if (freezeBitmap != null) { freezeBitmap.recycle(); freezeBitmap = null; }
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }
}
