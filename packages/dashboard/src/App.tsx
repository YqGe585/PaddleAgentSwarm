import { BrowserRouter, Routes, Route } from "react-router-dom";
import { Layout } from "./components/Layout";
import { FleetOverview } from "./pages/FleetOverview";
import { AgentDetail } from "./pages/AgentDetail";

export function App() {
  return (
    <BrowserRouter>
      <Layout>
        <Routes>
          <Route path="/" element={<FleetOverview />} />
          <Route path="/agents/:id" element={<AgentDetail />} />
        </Routes>
      </Layout>
    </BrowserRouter>
  );
}
