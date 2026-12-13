import type { EquipmentAgreementReference } from "@/server/agreement-coverage";

const agreementLabel={
  contract:"Contract", service:"Service agreement", maintenance:"Maintenance agreement", warranty:"Warranty",
};

export default function EquipmentAgreementCoverage({agreements}:{agreements:EquipmentAgreementReference[]}) {
  if (!agreements.length) {
    return <p className="text-sm text-slate-600">No approved agreement currently lists this equipment or facility.</p>;
  }
  return <ul className="space-y-2 text-sm">
    {agreements.map(agreement=><li key={agreement.id} className="break-words rounded-md border border-slate-200 p-2">
      <p className="font-semibold">{agreement.code} · {agreementLabel[agreement.kind]}</p>
      <p>Revision {agreement.revision} · {agreement.scope==="equipment"?"Equipment":"Facility"}</p>
      <p>{agreement.effectiveOn} through {agreement.expiresOn} (UTC)</p>
    </li>)}
  </ul>;
}
