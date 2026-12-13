package kr.buildingsafety.inspection.relay;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** 2026-12-13 [I19] 회전·4:3 자르기 뒤 가로 폭이 2000 이상 남도록 축소 배율을 고른다. */
public class RelayImageSampleTest {
    @Test
    public void portraitTwelveMegapixelKeepsFullResolution() {
        // 4000×3000 + EXIF 90° → 세로 3000×4000 → 가로 4:3 자르기 폭 3000 → 줄이면 1500 이라 줄이지 않는다
        assertEquals(1, RelayImage.sampleFor(4000, 3000, 90, 2000));
        assertEquals(1, RelayImage.sampleFor(4000, 3000, 270, 2000));
    }

    @Test
    public void landscapeTwelveMegapixelHalvesExactlyToTarget() {
        // 가로 4000×3000 은 반으로 줄여도 2000×1500 그대로(확대 없음) — 예전과 같다
        assertEquals(2, RelayImage.sampleFor(4000, 3000, 0, 2000));
    }

    @Test
    public void veryLargePhotoStillShrinks() {
        // 8000×6000(48MP) 가로 → 자르기 폭 8000 → 2배 줄여도 4000, 4배 줄여도 2000
        assertEquals(4, RelayImage.sampleFor(8000, 6000, 0, 2000));
        // 같은 사진 세로(90°) → 자르기 폭 6000 → 2배(3000)까지
        assertEquals(2, RelayImage.sampleFor(8000, 6000, 90, 2000));
    }
}
