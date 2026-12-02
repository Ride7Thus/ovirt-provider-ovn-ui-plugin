// New / Edit Security Group. The name is always sent: the provider answers 500
// to an update without it.
import { FormGroup, TextArea, TextInput } from '@patternfly/react-core';
import { useState } from 'react';
import type { SecurityGroup } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { keys, useApiMutation } from '../../app/data';
import { FormModal } from '../../components/Dialogs';
import { useT } from '../../i18n';

export function SecurityGroupDialog({ group, onClose }: { group?: SecurityGroup; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const isNew = !group;
  const [name, setName] = useState(group?.name ?? '');
  const [description, setDescription] = useState(group?.description ?? '');
  const save = useApiMutation(
    async () => {
      const body = { name: name.trim(), description: description.trim() };
      if (isNew) return (await api.network.POST('/security-groups', { body: { security_group: body } })).data!.security_group;
      return (await api.network.PUT('/security-groups/{security_group_id}', { params: { path: { security_group_id: group.id } }, body: { security_group: body } })).data!.security_group;
    },
    { invalidate: [keys.securityGroups], success: (_a, g) => t(isNew ? 'common.created' : 'common.updated', { kind: t('kind.sg'), name: g.name }) },
  );
  return (
    <FormModal id="sg" title={t(isNew ? 'sg.newTitle' : 'sg.editTitle')} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)} canSubmit={!!name.trim()} variant="small">
      <FormGroup label={t('common.name')} fieldId="sg-name" isRequired>
        <TextInput id="sg-name" value={name} onChange={(_e, v) => setName(v)} isDisabled={group?.name === 'Default'} />
      </FormGroup>
      <FormGroup label={t('sg.description')} fieldId="sg-description">
        <TextArea id="sg-description" value={description} onChange={(_e, v) => setDescription(v)} rows={3} />
      </FormGroup>
    </FormModal>
  );
}
