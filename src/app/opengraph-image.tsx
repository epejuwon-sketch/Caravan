import { ImageResponse } from "next/og";

export const alt = "CARAVAN — funding opportunities, verified first";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        background: "#08080a",
        padding: "72px",
        color: "#f4f1e8",
        fontFamily: "sans-serif",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
        <div
          style={{
            width: 18,
            height: 18,
            borderRadius: 9999,
            background: "#c9a227",
          }}
        />
        <div style={{ fontSize: 34, letterSpacing: 12, fontWeight: 600 }}>CARAVAN</div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div style={{ fontSize: 74, lineHeight: 1.1, fontWeight: 700, maxWidth: 900 }}>
          Funding opportunities, verified first.
        </div>
        <div style={{ fontSize: 30, color: "#a6a29a", maxWidth: 880 }}>
          Source-backed opportunity records for individuals, businesses and organisations.
          Nigeria first.
        </div>
      </div>

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: 24,
          color: "#a6a29a",
          borderTop: "1px solid #2e2e38",
          paddingTop: 28,
        }}
      >
        <div>Not a funder. No guaranteed funding.</div>
        <div style={{ color: "#c9a227" }}>Foundation build</div>
      </div>
    </div>,
    size,
  );
}
