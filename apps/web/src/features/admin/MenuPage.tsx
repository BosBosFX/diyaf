import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PageHeader, Tabs } from '../../components/ui/PageHeader';
import { CategoriesPanel } from './CategoriesPanel';
import { ItemsPanel } from './ItemsPanel';

export function MenuPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'items' | 'categories'>('items');
  return (
    <div>
      <PageHeader
        title={t('pages.menu')}
        subtitle={t('menu.subtitle')}
        actions={
          <Tabs
            label={t('pages.menu')}
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'items', label: t('menu.itemsTab') },
              { id: 'categories', label: t('menu.categoriesTab') },
            ]}
          />
        }
      />
      {tab === 'items' ? <ItemsPanel /> : <CategoriesPanel />}
    </div>
  );
}
