import 'es-module-shims';
import { convertV4RemoteEntry } from 'lib/v4/convert-v4-remote-entry';
import { runQuickstart } from './run-quickstart';

void runQuickstart({ convertLegacyRemoteEntryFn: convertV4RemoteEntry });
