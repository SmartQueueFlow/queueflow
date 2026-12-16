import { fetchAuthSession } from "aws-amplify/auth";
import outputs from "../../amplify_outputs.json";

const API_URL = outputs.custom.apiUrl;

export async function getQueues() {
  const session = await fetchAuthSession();

  const token = session.tokens?.idToken?.toString();

  if (!token) {
    throw new Error("User is not authenticated");
  }

  const response = await fetch(`${API_URL}queues`, {
    method: "GET",
    headers: {
      Authorization: token,
    },
  });

  if (!response.ok) {
    throw new Error(`API error: ${response.status}`);
  }

  return response.json();
}