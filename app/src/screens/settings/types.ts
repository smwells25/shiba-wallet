import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation';

/**
 * The navigation object of a Settings sub-screen, handed to the sections that link to other
 * screens. The sections only open other routes, so the type keeps navigate alone, which any
 * route of the stack can hand on.
 */
export type SettingsNavigation = Pick<NativeStackNavigationProp<RootStackParamList>, 'navigate'>;
