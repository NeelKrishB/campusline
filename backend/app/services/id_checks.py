"""
Lightweight open-source ID card & selfie liveness heuristics + Tesseract OCR.
Uses Pillow (HPND), NumPy (BSD), and Tesseract OCR (Apache 2.0).
Uncertain / spoof-sensitive cases are always routed to the Founder Review Queue.
"""

import io
import re
from typing import Any

import numpy as np
import pytesseract
from PIL import Image


def _laplacian_variance(gray: np.ndarray) -> float:
    """Discrete 2D Laplacian variance to measure focus sharpness (low = blurry)."""
    padded = np.pad(gray.astype(np.float32), 1, mode="edge")
    lap = (
        padded[:-2, 1:-1]
        + padded[2:, 1:-1]
        + padded[1:-1, :-2]
        + padded[1:-1, 2:]
        - 4.0 * padded[1:-1, 1:-1]
    )
    return float(np.var(lap))


def _glare_ratio(rgb: np.ndarray) -> float:
    """Fraction of pixels blown out to near-white across all channels (specular glare)."""
    bright = (rgb[:, :, 0] > 245) & (rgb[:, :, 1] > 245) & (rgb[:, :, 2] > 245)
    return float(np.mean(bright))


def _screen_moire_score(gray: np.ndarray) -> float:
    """
    Lightweight 2D FFT high-frequency periodic spike ratio heuristic to flag
    potential photos of phone/laptop screens or halftone printouts.
    """
    h, w = gray.shape
    size = min(256, h, w)
    if size < 32:
        return 0.0
    crop = gray[:size, :size].astype(np.float32)
    crop -= np.mean(crop)
    fft = np.abs(np.fft.fftshift(np.fft.fft2(crop)))
    cy, cx = size // 2, size // 2
    yy, xx = np.ogrid[:size, :size]
    dist = np.sqrt((yy - cy) ** 2 + (xx - cx) ** 2)
    mid_ring = (dist >= size * 0.15) & (dist <= size * 0.45)
    ring_vals = fft[mid_ring]
    if ring_vals.size == 0:
        return 0.0
    median = float(np.median(ring_vals)) + 1e-6
    peak = float(np.percentile(ring_vals, 99.8))
    return round(min(1.0, (peak / median) / 80.0), 3)


def _crop_quality(img: Image.Image) -> tuple[bool, str]:
    w, h = img.size
    if w < 240 or h < 150:
        return False, f"Image resolution too small ({w}x{h}); hold ID card closer."
    ratio = w / max(h, 1)
    if ratio < 0.55 or ratio > 2.6:
        return False, f"Unusual crop aspect ratio ({ratio:.2f}); capture full rectangular ID card."
    return True, "Good card framing"


def _normalize_tokens(text: str) -> set[str]:
    cleaned = re.sub(r"[^a-z0-9\s]", " ", text.lower())
    return {tok for tok in cleaned.split() if len(tok) >= 3}


def analyze_id_and_selfie(
    *,
    id_bytes: bytes,
    selfie_bytes: bytes,
    expected_name: str,
    expected_college_name: str,
    expected_college_domain: str,
    liveness_prompt: str,
) -> dict[str, Any]:
    flags: list[str] = []

    try:
        id_img = Image.open(io.BytesIO(id_bytes)).convert("RGB")
        selfie_img = Image.open(io.BytesIO(selfie_bytes)).convert("RGB")
    except Exception as exc:
        return {
            "valid_images": False,
            "flags": [f"Could not decode image: {exc}"],
            "needs_founder_review": True,
            "recommended_action": "retake",
        }

    # Resize large photos for fast deterministic laptop analysis
    id_small = id_img.copy()
    id_small.thumbnail((1024, 1024))
    id_rgb = np.array(id_small)
    id_gray = np.mean(id_rgb, axis=2)

    blur_var = round(_laplacian_variance(id_gray), 2)
    glare = round(_glare_ratio(id_rgb), 4)
    crop_ok, crop_msg = _crop_quality(id_img)
    moire = _screen_moire_score(id_gray)

    if blur_var < 35.0:
        flags.append(f"Low sharpness / possible blur (score={blur_var})")
    if glare > 0.22:
        flags.append(f"High specular glare detected ({glare * 100:.1f}% blown-out pixels)")
    if not crop_ok:
        flags.append(crop_msg)
    if moire > 0.45:
        flags.append(f"Possible screen moiré / printout pattern detected (score={moire})")

    # Check EXIF / AI-generator hints
    exif = id_img.getexif()
    software_tag = str(exif.get(305, "")).lower() if exif else ""
    if any(k in software_tag for k in ("midjourney", "dall-e", "stable diffusion", "photoshop", "gimp")):
        flags.append(f"Edited or AI software metadata detected ({software_tag})")

    # Open-source OCR via Tesseract
    ocr_text = ""
    try:
        ocr_text = pytesseract.image_to_string(id_small, timeout=8).strip()
    except Exception as exc:
        flags.append(f"OCR unavailable: {exc}")

    ocr_tokens = _normalize_tokens(ocr_text)
    name_tokens = _normalize_tokens(expected_name)
    college_tokens = _normalize_tokens(expected_college_name) | _normalize_tokens(
        expected_college_domain.split(".")[0]
    )

    name_matches = len(name_tokens & ocr_tokens) if name_tokens else 0
    college_matches = len(college_tokens & ocr_tokens) if college_tokens else 0
    name_readable = name_matches > 0
    college_readable = college_matches > 0

    if not name_readable:
        flags.append("Registered name not clearly read by OCR — needs human founder check")
    if not college_readable:
        flags.append("College name/domain not clearly read by OCR — needs human founder check")

    # Selfie basic quality + liveness verification metadata
    selfie_small = selfie_img.copy()
    selfie_small.thumbnail((720, 720))
    selfie_rgb = np.array(selfie_small)
    selfie_gray = np.mean(selfie_rgb, axis=2)
    selfie_blur = round(_laplacian_variance(selfie_gray), 2)
    if selfie_blur < 20.0:
        flags.append(f"Selfie appears blurry (score={selfie_blur})")

    # Lightweight mode always routes to Founder Review Queue for face match & spoof confirmation
    recommended = "review_approve_candidate" if len(flags) == 0 else "manual_review_flagged"

    return {
        "valid_images": True,
        "id_card": {
            "width": id_img.size[0],
            "height": id_img.size[1],
            "blur_variance": blur_var,
            "blur_ok": blur_var >= 35.0,
            "glare_ratio": glare,
            "glare_ok": glare <= 0.22,
            "crop_ok": crop_ok,
            "crop_message": crop_msg,
            "screen_or_printout_score": moire,
            "spoof_flag": moire > 0.45,
        },
        "ocr": {
            "excerpt": ocr_text[:300],
            "name_readable": name_readable,
            "college_readable": college_readable,
        },
        "selfie": {
            "width": selfie_img.size[0],
            "height": selfie_img.size[1],
            "blur_variance": selfie_blur,
            "liveness_prompt": liveness_prompt,
            "face_match_mode": "founder_human_review",
        },
        "flags": flags,
        "needs_founder_review": True,
        "recommended_action": recommended,
    }
