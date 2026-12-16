import { useState } from "react";
import { Authenticator } from "@aws-amplify/ui-react";

import { getQueues } from "./services/queueService";

function App() {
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
    <Authenticator>
      {({ signOut, user }) => (
        <main>
          <h1>Queue Flow</h1>

          <p>Welcome {user?.signInDetails?.loginId}</p>

          <button onClick={testConnection}>
            Test AWS Connection
          </button>

          <button onClick={signOut}>
            Sign Out
          </button>

          <pre>{result}</pre>
        </main>
      )}
    </Authenticator>
  );
}

export default App;