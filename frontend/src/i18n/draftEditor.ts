import i18n from './index';
import en from './locales/draftEditor.en.json';
import de from './locales/draftEditor.de.json';
import fr from './locales/draftEditor.fr.json';

for (const [language, draftEditor] of Object.entries({ en, de, fr })) {
  i18n.addResourceBundle(language, 'translation', { draftEditor });
}
