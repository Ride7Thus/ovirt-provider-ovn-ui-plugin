// New / Edit Security Group. An update sends the name only when it changes:
// any spelling of "default" is reserved for the Default group (provider 1.3.1
// answers 409, also to a PUT of Default with its own name).
import { FormGroup, TextArea, TextInput } from '@patternfly/react-core';
import { useState } from 'react';
import type { SecurityGroup, SecurityGroupUpdate } from '@ovn-ui/shared';
import { useApi } from '../../app/auth';
import { isDefaultSgName, keys, useApiMutation } from '../../app/data';
import { FormModal } from '../../components/Dialogs';
import { useT } from '../../i18n';
import { fieldError } from '../subnets/SubnetFields';

export function SecurityGroupDialog({ group, onClose }: { group?: SecurityGroup; onClose: () => void }) {
  const { t } = useT();
  const api = useApi();
  const isNew = !group;
  const [name, setName] = useState(group?.name ?? '');
  const [description, setDescription] = useState(group?.description ?? '');
  const renamed = isNew || name.trim() !== group.name;
  const nameError = renamed && isDefaultSgName(name) ? t('sg.errReserved', { name: name.trim() }) : undefined;
  const save = useApiMutation(
    async () => {
      if (isNew) return (await api.network.POST('/security-groups', { body: { security_group: { name: name.trim(), description: description.trim() } } })).data!.security_group;
      const body: SecurityGroupUpdate = { description: description.trim() };
      if (renamed) body.name = name.trim();
      return (await api.network.PUT('/security-groups/{security_group_id}', { params: { path: { security_group_id: group.id } }, body: { security_group: body } })).data!.security_group;
    },
    { invalidate: [keys.securityGroups], success: (_a, g) => t(isNew ? 'common.created' : 'common.updated', { kind: t('kind.sg'), name: g.name }) },
  );
  return (
    <FormModal id="sg" title={t(isNew ? 'sg.newTitle' : 'sg.editTitle')} isOpen onClose={onClose} onSubmit={() => save.mutateAsync(undefined)} canSubmit={!!name.trim() && !nameError} variant="small">
      <FormGroup label={t('common.name')} fieldId="sg-name" isRequired>
        <TextInput id="sg-name" value={name} onChange={(_e, v) => setName(v)} isDisabled={group?.name === 'Default'} validated={nameError ? 'error' : 'default'} />
        {fieldError(nameError)}
      </FormGroup>
      <FormGroup label={t('sg.description')} fieldId="sg-description">
        <TextArea id="sg-description" value={description} onChange={(_e, v) => setDescription(v)} rows={3} />
      </FormGroup>
    </FormModal>
  );
}
