import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RequireAuth } from "../components/RequireAuth";
import { demoUser, mockApi, renderAt } from "../test-utils";
import Login from "./Login";
import Register from "./Register";

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

it("signs in and stores the token", async () => {
  const fetchMock = mockApi((url) =>
    url.endsWith("/api/auth/login") ? { body: { token: "tok-123", user: demoUser() } } : undefined,
  );
  renderAt(
    "/login",
    <>
      <Route path="/login" element={<Login />} />
      <Route path="/dashboard" element={<p>dashboard page</p>} />
    </>,
  );
  await userEvent.type(screen.getByLabelText("Email"), "asha@example.com");
  await userEvent.type(screen.getByLabelText("Password"), "greenCity9");
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByText("dashboard page")).toBeInTheDocument();
  expect(localStorage.getItem("ww_token")).toBe("tok-123");
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
    email: "asha@example.com",
    password: "greenCity9",
  });
});

it("shows the server's error on a failed sign-in", async () => {
  mockApi(() => ({ status: 401, body: { error: "Wrong email or password" } }));
  renderAt("/login", <Route path="/login" element={<Login />} />);
  await userEvent.type(screen.getByLabelText("Email"), "asha@example.com");
  await userEvent.type(screen.getByLabelText("Password"), "nope");
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Wrong email or password");
});

it("shows field-level validation errors from registration", async () => {
  mockApi(
    (url) => (url.endsWith("/api/areas") ? { body: { areas: [] } } : undefined),
    (url) =>
      url.endsWith("/api/auth/register")
        ? {
            status: 400,
            body: {
              error: "Invalid request",
              issues: [{ path: "password", message: "Password must contain a letter and a number" }],
            },
          }
        : undefined,
  );
  renderAt("/register", <Route path="/register" element={<Register />} />);
  await userEvent.type(screen.getByLabelText("Full name"), "Asha");
  await userEvent.type(screen.getByLabelText("Email"), "asha@example.com");
  await userEvent.type(screen.getByLabelText("Password"), "onlyletters");
  await userEvent.click(screen.getByRole("button", { name: "Create account" }));
  expect(await screen.findByText("Password must contain a letter and a number")).toBeInTheDocument();
});

it("prefills the referral code from an invite link", async () => {
  mockApi((url) => (url.endsWith("/api/areas") ? { body: { areas: [] } } : undefined));
  renderAt("/register?ref=ABCD2345", <Route path="/register" element={<Register />} />);
  expect(screen.getByLabelText("Referral code (optional)")).toHaveValue("ABCD2345");
});

const guarded = (
  <>
    <Route path="/login" element={<p>login page</p>} />
    <Route path="/forbidden" element={<p>forbidden page</p>} />
    <Route
      path="/admin"
      element={
        <RequireAuth roles={["admin"]}>
          <p>admin area</p>
        </RequireAuth>
      }
    />
  </>
);

it("route guard: redirects signed-out users to login", async () => {
  mockApi();
  renderAt("/admin", guarded);
  expect(await screen.findByText("login page")).toBeInTheDocument();
});

it("route guard: blocks the wrong role and allows the right one", async () => {
  localStorage.setItem("ww_token", "t");
  mockApi((url) => (url.endsWith("/api/auth/me") ? { body: { user: demoUser("household") } } : undefined));
  const first = renderAt("/admin", guarded);
  expect(await screen.findByText("forbidden page")).toBeInTheDocument();
  first.unmount();

  mockApi((url) => (url.endsWith("/api/auth/me") ? { body: { user: demoUser("admin") } } : undefined));
  renderAt("/admin", guarded);
  expect(await screen.findByText("admin area")).toBeInTheDocument();
});

it("signs out when the gateway rejects a stored token", async () => {
  localStorage.setItem("ww_token", "revoked");
  mockApi(() => ({ status: 401, body: { error: "Your session is no longer valid" } }));
  renderAt("/admin", guarded);
  expect(await screen.findByText("login page")).toBeInTheDocument();
  await waitFor(() => expect(localStorage.getItem("ww_token")).toBeNull());
});

it("after signing in, doesn't send a user back to a page their role can't open", async () => {
  const { default: Login } = await import("./Login");
  mockApi((url) =>
    url.endsWith("/api/auth/login") ? { body: { token: "t", user: demoUser("collector") } } : undefined,
  );
  renderAt(
    { pathname: "/login", state: { from: "/admin/routes" } },
    <>
      <Route path="/login" element={<Login />} />
      <Route path="/dashboard" element={<p>dashboard page</p>} />
      <Route path="/admin/routes" element={<p>admin page</p>} />
    </>,
  );
  await userEvent.type(screen.getByLabelText("Email"), "c@example.com");
  await userEvent.type(screen.getByLabelText("Password"), "Passw0rd!");
  await userEvent.click(screen.getByRole("button", { name: /sign in/i }));
  expect(await screen.findByText("dashboard page")).toBeInTheDocument();
});
