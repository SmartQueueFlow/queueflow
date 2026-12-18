import { Loading } from "../components/Ui";
import { useEffect, useState } from "react";
import type { Service } from "../../shared/v2";
import { apiRequest } from "../services/queueService";
import { publicOrigin } from "../services/apiConfig";
export default function Qr({ id }: { id: string }) {
  const [asset, set] = useState<{ url: string; png: string; name: string }>(),
    [notice, say] = useState("");
  useEffect(() => {
    const controller = new AbortController(),
      signal = controller.signal;
    void apiRequest<Service>("/work/services/" + id, { signal })
      .then(async ({ data }) => {
        if (!data || data.status === "ARCHIVED") throw Error();
        const url =
          publicOrigin() + "/s/" + encodeURIComponent(data.publicServiceId);
        const qr = await import("qrcode");
        const png = await qr.toDataURL(url, {
          width: 1024,
          margin: 4,
          errorCorrectionLevel: "M",
        });
        if (!signal.aborted) set({ url, png, name: data.name });
      })
      .catch(() => {
        if (!signal.aborted)
          say(
            "Cannot generate this QR. Check the service and configured origin.",
          );
      });
    return () => controller.abort();
  }, [id]);
  return (
    <section className="panel qr">
      <h1>{asset?.name ?? "Service QR"}</h1>
      {!asset && !notice && <Loading label="Generating QR code…" />}
      {asset && (
        <>
          <p>Scan to choose a counter and get a ticket</p>
          <img
            width={320}
            style={{ maxWidth: "100%" }}
            src={asset.png}
            alt={"QR code for " + asset.name}
          />
          <p>{asset.url}</p>
          <div className="actions">
            <a href={asset.png} download={id + ".png"}>
              Download PNG
            </a>
            <button
              onClick={() =>
                !navigator.clipboard
                  ? say("Select the link above to copy it.")
                  : void navigator.clipboard.writeText(asset.url).then(
                      () => say("Link copied."),
                      () => say("Select the link above to copy it."),
                    )
              }
            >
              Copy link
            </button>
            <button onClick={() => window.print()}>Print</button>
          </div>
        </>
      )}
      <p role="status">{notice}</p>
    </section>
  );
}
