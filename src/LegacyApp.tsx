import { useEffect, useState } from "react";
import {
  Authenticator,
  Button,
  Flex,
  Heading,
  Tabs,
} from "@aws-amplify/ui-react";
import { fetchAuthSession } from "aws-amplify/auth";

import CustomerHome from "./pages/CustomerHome";
import StaffHome from "./pages/StaffHome";

function HomeTabs({ userId }: { userId?: string }) {
  const [isStaff, setIsStaff] = useState(false);

  useEffect(() => {
    let active = true;

    fetchAuthSession()
      .then(({ tokens }) => {
        const groups = tokens?.idToken?.payload["cognito:groups"];
        if (active && Array.isArray(groups) && groups.includes("Staff")) {
          setIsStaff(true);
        }
      })
      .catch(() => {
        // Keep the customer view when the session cannot be read.
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <Tabs.Container defaultValue="customer" isLazy>
      <Tabs.List aria-label="Queue views" spacing="relative">
        <Tabs.Item value="customer">Customer</Tabs.Item>
        {isStaff && <Tabs.Item value="staff">Staff</Tabs.Item>}
      </Tabs.List>
      <Tabs.Panel value="customer">
        <CustomerHome userId={userId} />
      </Tabs.Panel>
      {isStaff && (
        <Tabs.Panel value="staff" tabIndex={0}>
          <StaffHome />
        </Tabs.Panel>
      )}
    </Tabs.Container>
  );
}

function App() {
  return (
    <Authenticator hideSignUp>
      {({ signOut, user }) => (
        <Flex
          as="main"
          direction="column"
          maxWidth="64rem"
          margin="0 auto"
          padding="1.5rem"
        >
          <Flex as="header" alignItems="center" wrap="wrap">
            <Heading level={1} fontSize="1.75rem" grow={1}>
              Queue Flow
            </Heading>
            <span style={{ overflowWrap: "anywhere" }}>
              Welcome {user?.signInDetails?.loginId}
            </span>
            <Button onClick={signOut}>Sign Out</Button>
          </Flex>
          <HomeTabs key={user?.userId} userId={user?.userId} />
        </Flex>
      )}
    </Authenticator>
  );
}

export default App;
