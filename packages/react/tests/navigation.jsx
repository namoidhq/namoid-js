import React from "react";
import { createRoot } from "react-dom/client";
import {
  HostedAuthButton,
  NamoIDProvider,
  completeHostedAuthRedirect,
  useNamoID,
  SignInButton,
  SignUpButton,
  SignOutButton,
  UserButton,
  useAuthConfig,
} from "../dist/index.js";

function Callback() {
  const client = useNamoID();
  const [message, setMessage] = React.useState("Checking…");
  React.useEffect(() => {
    completeHostedAuthRedirect(client)
      .then(({ identity }) => setMessage("Welcome " + identity.name))
      .catch(error => setMessage("Try again " + error.code));
  }, [client]);
  return <p>{message}</p>;
}

function Navigation() {
  const { config, error } = useAuthConfig();
  const search = new URLSearchParams(location.search);
  const localOnly = search.has("local");
  const logout = async () => {
    if (search.has("fail")) throw new Error("Local logout failed");
    document.title = "Local session cleared";
  };

  return <nav aria-label="Acme" data-ready={Boolean(config || error)}>
    {search.has("legacy")
      ? <HostedAuthButton redirectUri={location.origin + "/callback"} />
      : <SignInButton />}
    <SignUpButton>{search.has("custom") ? "Create account" : undefined}</SignUpButton>
    <UserButton />
    <SignOutButton
      onSignOut={logout}
      {...(localOnly ? {} : {
        idTokenHint: "sample-id-token",
        postLogoutRedirectUri: location.origin + "/",
      })}
    />
  </nav>;
}

createRoot(document.getElementById("root")).render(
  <NamoIDProvider clientId="acme" redirectUri={location.origin + "/callback"}>
    {location.pathname.startsWith("/callback") ? <Callback /> : <Navigation />}
  </NamoIDProvider>,
);
