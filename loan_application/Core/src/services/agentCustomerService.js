import axiosInstance from '../api/axiosInstance';
import { getAccessToken } from '../auth/tokenStore';

let allCustomersRequest = null;
let allCustomersRequestKey = '';

function getCustomerListSessionKey() {
  return getAccessToken() || '';
}

export const agentCustomerService = {
  createCustomer: async (customerData) => {
    const response = await axiosInstance.post('/AgentAddCustomer', customerData);
    return response.data;
  },

  getAllCustomers: async () => {
    const requestKey = getCustomerListSessionKey();
    if (allCustomersRequest && allCustomersRequestKey === requestKey) {
      return allCustomersRequest;
    }

    let request;
    request = axiosInstance.get('/AgentAddCustomer/my')
      .then((response) => response.data)
      .finally(() => {
        if (allCustomersRequest === request) {
          allCustomersRequest = null;
          allCustomersRequestKey = '';
        }
      });

    allCustomersRequestKey = requestKey;
    allCustomersRequest = request;
    return request;
  },

  getCustomerById: async (id) => {
    const response = await axiosInstance.get(`/AgentAddCustomer/${id}`);
    return response.data;
  },

  uploadDocument: async (formData) => {
    const response = await axiosInstance.post('/AgentCustomerDocument/upload', formData);
    return response.data;
  },

  registerCustomer: async (customerData) => {
    const response = await axiosInstance.post('/user/register', customerData);
    return response.data;
  },

  getDocumentsByCustomerId: async (agentCustomerId) => {
    const response = await axiosInstance.get(`/AgentCustomerDocument/bycustomer/${agentCustomerId}`);
    return response.data;
  },

  downloadDocument: async (id) => {
    // For download, we need responseType blob to handle file data correctly
    const response = await axiosInstance.get(`/AgentCustomerDocument/download/${id}`, {
      responseType: 'blob'
    });
    return response.data;
  },

  getDocumentRejections: async () => {
    const response = await axiosInstance.get('/BackOfficeDocumentRejection');
    return response.data;
  },

  downloadKycDocument: async (path) => {
    let serverPath = String(path || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!serverPath.startsWith('UploadedFiles/')) {
      serverPath = `UploadedFiles/${serverPath}`;
    }
    const response = await axiosInstance.get(
      `/ApplicationKYCDocuments/download?path=${encodeURIComponent(serverPath)}`,
      {
        responseType: 'blob',
      }
    );
    return response.data;
  },

  updateCustomer: async (id, customerData) => {
    const response = await axiosInstance.put(`/AgentAddCustomer/${id}`, customerData);
    if (response?.status === 204) {
      return { success: true, status: 204 };
    }
    return response?.data ?? { success: true };
  },

  deleteCustomer: async (id, modifiedBy) => {
    const response = await axiosInstance.delete(`/AgentAddCustomer/${id}?modifiedBy=${modifiedBy}`);
    return response?.data ?? { success: true };
  }
};

