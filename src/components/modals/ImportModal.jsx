import { useApp } from '../../context/AppContext';
import { resolveConfig } from '../../lib/clientConfig';
import BankingImportModal from './BankingImportModal';
import LandImportModal from './import/LandImportModal';

// A workspace with companies (banking) imports relationship sheets — person, company,
// note per row — which is a different shape from a land list, so it gets its own screens.
export default function ImportModal(props) {
  const { currentClient } = useApp();
  return resolveConfig(currentClient).companies
    ? <BankingImportModal {...props} />
    : <LandImportModal {...props} />;
}
