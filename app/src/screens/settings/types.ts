import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation';

/** The Settings route's navigation object, handed to the sections that link to other screens. */
export type SettingsNavigation = NativeStackScreenProps<RootStackParamList, 'Settings'>['navigation'];
