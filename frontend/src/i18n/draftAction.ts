import i18n from './index';
import en from './locales/draftAction.en.json';
import de from './locales/draftAction.de.json';
import fr from './locales/draftAction.fr.json';

for (const [language, draftAction] of Object.entries({ en, de, fr })) {
  i18n.addResourceBundle(language, 'translation', { draftAction });
}
