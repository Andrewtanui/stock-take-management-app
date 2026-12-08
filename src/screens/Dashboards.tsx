import { ExternalLink } from "lucide-react";
import { PageHead } from "../ui/kit";

// Nicole's Power BI report in the NKG Fabric workspace (reads NKG_Demo). The viewer's own Microsoft
// sign-in opens it (autoAuth), so they need access to the workspace or the report.
const TENANT = "321a398d-e261-4d65-adec-c9cc85f02498";
const WORKSPACE = "ade9c361-3a08-4382-87d6-7cc8e3237948";
const REPORT = "502abc97-c861-42cf-b9aa-bac7040fe4dc";
/** Opens the report to this saved view (bookmark); drop it to land on the report's default page. */
const BOOKMARK = "471b691d-4a2f-4a47-8d29-27ed3b3dfeb0";
const EMBED = `https://app.powerbi.com/reportEmbed?reportId=${REPORT}&groupId=${WORKSPACE}&autoAuth=true&ctid=${TENANT}&bookmarkGuid=${BOOKMARK}`;
const OPEN = `https://app.fabric.microsoft.com/groups/${WORKSPACE}/reports/${REPORT}?ctid=${TENANT}&pbi_source=linkShare&bookmarkGuid=${BOOKMARK}`;

/** Reports › Dashboards: the Power BI dashboards on the same Dataverse data, inside the Hub. */
export default function Dashboards() {
  return (
    <div className="page">
      <PageHead
        title="Dashboards"
        sub="Power BI dashboards on the same stock take data: count day live, Level 1 reconciliation and more. Opens with your Microsoft sign-in."
        actions={
          <a className="btn" href={OPEN} target="_blank" rel="noreferrer">
            <ExternalLink size={16} aria-hidden /> Open in Power BI
          </a>
        }
      />
      <section className="panel dash-panel">
        <iframe className="dash-frame" title="Stock take dashboards (Power BI)" src={EMBED} allowFullScreen />
        <p className="muted small">
          Blank or asking you to sign in? Use Open in Power BI. If it says you don't have access, ask the report owner to share the workspace with you.
        </p>
      </section>
    </div>
  );
}
