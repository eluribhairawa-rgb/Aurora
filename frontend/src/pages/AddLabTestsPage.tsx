import type { Dispatch, SetStateAction } from "react";
import CatalogueSetupPage from "./CatalogueSetupPage";
import type { Notice } from "../types";

type Props = { setNotice: Dispatch<SetStateAction<Notice | null>>; canEdit: boolean };

export default function AddLabTestsPage({ setNotice, canEdit }: Props) {
  return <CatalogueSetupPage mode="lab-tests" setNotice={setNotice} canEdit={canEdit} />;
}
