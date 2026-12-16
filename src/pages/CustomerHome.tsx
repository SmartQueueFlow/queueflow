import { useState } from "react";
import { Button, Heading } from "@aws-amplify/ui-react";
import { getQueues } from "../services/queueService";

export default function CustomerHome() {
  const [result, setResult] = useState("");

  async function testConnection() {
    try {
      const data = await getQueues();
      setResult(JSON.stringify(data, null, 2));
    } catch (error) {
      setResult(String(error));
    }
  }

  return (
    <>
      <Heading level={2} fontSize="1.25rem" marginBottom="1rem">
        Customer home
      </Heading>
      <Button variation="primary" onClick={testConnection}>
        Test AWS Connection
      </Button>
      <pre role="status" style={{ overflowX: "auto" }}>
        {result}
      </pre>
    </>
  );
}
