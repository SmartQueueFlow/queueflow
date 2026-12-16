import outputs from "../../amplify_outputs.json";

export function getApiBaseUrl() {
  return outputs.custom.apiUrl.replace(/\/+$/, "");
}
