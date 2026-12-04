import { useStore } from "../data/store";
import { Chip, PageHead, ReadOnly } from "../ui/kit";
import ThirdPartyImport from "./ThirdPartyImport";

/**
 * Stock take › Third-party warehouse import: load a third party's own stamped stock-balance report
 * (the PDF they send) as that warehouse's count, so Level 1 compares it with XBS. One parser per
 * warehouse layout. AGL is NOT loaded here — it is counted in the app like Ibero.
 */
export default function CountImport() {
  const store = useStore();
  const allowed = store.can("Import XBS stock");
  const st = store.stockTake;

  return (
    <div className="page">
      <PageHead
        title="Third-party warehouse import"
        sub="Load a third-party warehouse's own stamped stock-balance report (the PDF they send) as that warehouse's count. It is matched to the warehouse's XBS lots and Level 1 runs on it straight after. AGL is counted in the app, not here."
      />
      {!allowed && <ReadOnly who="Operations Admin or IT Admin" />}

      <section className="panel">
        <div className="row-between">
          <h2 className="h3">Stock take</h2>
          {st ? <Chip tone={st.status === "Count in progress" ? "ok" : "warn"}>{st.status}</Chip> : <Chip tone="neutral">None open</Chip>}
        </div>
        {st ? (
          <p className="small">
            <strong>{st.title}</strong>. The report is loaded into this stock take and compared with its XBS import.
            {st.status !== "Count in progress" && " It isn't in Count in progress, so a report can't be loaded into it."}
          </p>
        ) : (
          <p className="readonly">Create the stock take (and import its XBS stock) first.</p>
        )}
      </section>

      {st && <ThirdPartyImport allowed={allowed} />}
    </div>
  );
}
