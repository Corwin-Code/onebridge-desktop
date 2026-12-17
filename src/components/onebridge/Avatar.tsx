import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import type { Desktop } from "../OneBridgeExperience";

const types = ["image/png", "image/jpeg", "image/webp"];
const side = 256;

export async function cropAvatar(file: File) {
  if (!types.includes(file.type)) throw Error("format");
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const starts = (offset: number, bytes: number[]) =>
    bytes.every((b, i) => header[offset + i] === b);
  if (
    !(
      starts(0, [137, 80, 78, 71, 13, 10, 26, 10]) ||
      starts(0, [255, 216, 255]) ||
      (starts(0, [82, 73, 70, 70]) && starts(8, [87, 69, 66, 80]))
    )
  )
    throw Error("format");
  const image = await createImageBitmap(file);
  try {
    const crop = Math.min(image.width, image.height);
    if (!crop) throw Error("empty");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = side;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("canvas");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      image,
      (image.width - crop) / 2,
      (image.height - crop) / 2,
      crop,
      crop,
      0,
      0,
      side,
      side,
    );
    // WebKit may encode to PNG when WebP export is unavailable.
    const url = canvas.toDataURL("image/webp", 0.85);
    if (!/^data:image\/(webp|png);base64,/.test(url)) throw Error("encoding");
    return url;
  } finally {
    image.close();
  }
}

export function Avatar({ prefs }: { prefs: Desktop["prefs"] }) {
  return (
    <span className="ob-face">
      {prefs.user.avatar ? (
        <img src={prefs.user.avatar} alt="" width={33} height={33} />
      ) : (
        prefs.initials
      )}
    </span>
  );
}

export function AvatarEditor({ d }: { d: Desktop }) {
  const { prefs, t } = d;
  const input = useRef<HTMLInputElement>(null);
  const revision = useRef(0);
  const [error, fail] = useState("");
  useEffect(
    () => () => {
      revision.current++;
    },
    [],
  );
  async function change(file?: File) {
    const seq = ++revision.current;
    fail("");
    try {
      const url = file ? await cropAvatar(file) : "";
      if (seq === revision.current) prefs.setUser("avatar", url);
    } catch (err) {
      if (seq !== revision.current) return;
      fail(
        err instanceof DOMException && err.name === "QuotaExceededError"
          ? t("本地空间不足，无法保存头像", "Not enough local storage")
          : t(
              "请选择有效的 PNG、JPG 或 WebP 图片",
              "Choose a valid PNG, JPG or WebP image",
            ),
      );
    }
  }
  return (
    <div className="ob-avatar">
      <button
        type="button"
        className="ob-avatar-edit"
        aria-label={t("上传头像", "Upload photo")}
        title={t("上传头像", "Upload photo")}
        onClick={() => input.current?.click()}
      >
        <Avatar prefs={prefs} />
        <span className="ob-camera">
          <Camera size={17} />
        </span>
      </button>
      <input
        hidden
        type="file"
        ref={input}
        accept={types.join(",")}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void change(file);
        }}
      />
      {prefs.user.avatar && (
        <button className="v-link" onClick={() => void change()}>
          {t("恢复默认", "Reset")}
        </button>
      )}
      {error && (
        <span role="alert" className="v-orange">
          {error}
        </span>
      )}
    </div>
  );
}
