import { defineModule } from '@directus/extensions-sdk';
import ModuleComponent from './module.vue';

export default defineModule({
	id: 'api-management',
	name: 'API Management',
	icon: 'hub',
	preRegisterCheck(user) {
		return Boolean(user.admin_access);
	},
	routes: [
		{
			path: '',
			component: ModuleComponent,
		},
		{
			path: ':section',
			component: ModuleComponent,
			props: true,
		},
	],
});
