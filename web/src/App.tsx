import { Route, Routes } from "react-router";
import Layout from "./components/Layout";
import { RequireAuth } from "./components/RequireAuth";
import AdminAnalytics from "./pages/AdminAnalytics";
import AdminHubs from "./pages/AdminHubs";
import AdminRewards from "./pages/AdminRewards";
import AdminRoutes from "./pages/AdminRoutes";
import AdminUsers from "./pages/AdminUsers";
import CertificatePage from "./pages/CertificatePage";
import CollectorRoute from "./pages/CollectorRoute";
import Community from "./pages/Community";
import Dashboard from "./pages/Dashboard";
import Home from "./pages/Home";
import HubCheckIn from "./pages/HubCheckIn";
import Hubs from "./pages/Hubs";
import Leaderboard from "./pages/Leaderboard";
import Login from "./pages/Login";
import { MessagePage } from "./pages/Message";
import Profile from "./pages/Profile";
import Register from "./pages/Register";
import Rewards from "./pages/Rewards";
import Schedule from "./pages/Schedule";
import Sort from "./pages/Sort";
import Status from "./pages/Status";

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="login" element={<Login />} />
        <Route path="register" element={<Register />} />
        <Route path="status" element={<Status />} />
        <Route path="hubs" element={<Hubs />} />
        <Route
          path="hubs/check-in"
          element={
            <RequireAuth roles={["household"]}>
              <HubCheckIn />
            </RequireAuth>
          }
        />
        <Route
          path="admin/hubs"
          element={
            <RequireAuth roles={["admin"]}>
              <AdminHubs />
            </RequireAuth>
          }
        />
        <Route
          path="schedule"
          element={
            <RequireAuth roles={["household"]}>
              <Schedule />
            </RequireAuth>
          }
        />
        <Route
          path="sort"
          element={
            <RequireAuth>
              <Sort />
            </RequireAuth>
          }
        />
        <Route
          path="profile"
          element={
            <RequireAuth>
              <Profile />
            </RequireAuth>
          }
        />
        <Route
          path="collector"
          element={
            <RequireAuth roles={["collector"]}>
              <CollectorRoute />
            </RequireAuth>
          }
        />
        <Route
          path="admin/routes"
          element={
            <RequireAuth roles={["admin"]}>
              <AdminRoutes />
            </RequireAuth>
          }
        />
        <Route
          path="admin/users"
          element={
            <RequireAuth roles={["admin"]}>
              <AdminUsers />
            </RequireAuth>
          }
        />
        <Route path="certificates/:id" element={<CertificatePage />} />
        <Route
          path="rewards"
          element={
            <RequireAuth roles={["household"]}>
              <Rewards />
            </RequireAuth>
          }
        />
        <Route
          path="community"
          element={
            <RequireAuth roles={["household"]}>
              <Community />
            </RequireAuth>
          }
        />
        <Route
          path="leaderboard"
          element={
            <RequireAuth roles={["household", "admin"]}>
              <Leaderboard />
            </RequireAuth>
          }
        />
        <Route
          path="admin/rewards"
          element={
            <RequireAuth roles={["admin"]}>
              <AdminRewards />
            </RequireAuth>
          }
        />
        <Route
          path="dashboard"
          element={
            <RequireAuth>
              <Dashboard />
            </RequireAuth>
          }
        />
        <Route
          path="admin/analytics"
          element={
            <RequireAuth roles={["admin"]}>
              <AdminAnalytics />
            </RequireAuth>
          }
        />
        <Route
          path="forbidden"
          element={<MessagePage title="No access" text="Your account doesn't have access to that page." />}
        />
        <Route path="*" element={<MessagePage title="Page not found" text="That page doesn't exist." />} />
      </Route>
    </Routes>
  );
}
