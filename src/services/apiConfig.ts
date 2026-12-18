import outputs from "../../amplify_outputs.json";

export function getApiBaseUrl() {
  return outputs.custom.apiUrl.replace(/\/+$/, "");
}

export function publicOrigin() {
  const url = (outputs.custom as { publicOrigin?: string }).publicOrigin;
  if (
    !url ||
    new URL(url).origin !== url ||
    !(url.startsWith("https://") || url === "http://localhost:5173")
  ) {
    throw new Error("Missing trusted public origin");
  }
  return url;
}
