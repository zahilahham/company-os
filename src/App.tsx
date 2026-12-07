import { useEffect } from "react";
import { CommandBar } from "./components/CommandBar";
import { Hud } from "./components/Hud";
import { BgBanner } from "./components/Office";
import { Inspector } from "./components/Inspector";
import { Modals } from "./components/Modals";
import { DeptMenu } from "./components/Agents";
import { Transcript } from "./components/Transcript";
import { api } from "./game/api";
import { connectLive } from "./game/live";
import { applyBrand } from "./game/brand";
import { setState, useStore } from "./game/store";
import { World } from "./game/World";

export function App() {
  const toast = useStore((s) => s.toast);
  const loaded = useStore((s) => !!s.company);
  const brand = useStore((s) => s.brand);

  useEffect(() => applyBrand(brand), [brand]);

  useEffect(() => {
    Promise.all([api.info(), api.company(), api.brand()])
      .then(([info, company, brand]) => setState({ info, company, brand, modal: company.name ? null : "onboarding" }))
      .catch(() => setState({ toast: "Can't reach the API server. Is `npm run dev` running?" }));
    return connectLive();
  }, []);

  return (
    <div className="app">
      <Hud />
      <main className="main">
        <section className="stage">
          {loaded && <World />}
          <BgBanner />
          <Inspector />
          <CommandBar />
        </section>
        <Transcript />
      </main>
      <Modals />
      <DeptMenu />
      {toast && <div className="toast">{toast}</div>}
      {brand.showPoweredBy && brand.productName !== "CompanyOS" && <div className="powered">Powered by CompanyOS</div>}
    </div>
  );
}
