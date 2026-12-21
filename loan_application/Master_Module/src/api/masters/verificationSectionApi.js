import axiosInstance from '../axiosInstance';

export const getVerificationSections = async (includeInactive = true) => {
  const response = await axiosInstance.get('/VerificationSectionMaster', {
    params: { includeInactive },
  });
  return response.data;
};

export const getVerificationSectionById = async (id) => {
  const response = await axiosInstance.get(`/VerificationSectionMaster/${encodeURIComponent(id)}`);
  return response.data;
};

export const createVerificationSection = async (data) => {
  const response = await axiosInstance.post('/VerificationSectionMaster', data);
  return response.data;
};

export const updateVerificationSection = async (id, data) => {
  const response = await axiosInstance.put(`/VerificationSectionMaster/${encodeURIComponent(id)}`, data);
  return response.data;
};

export const deleteVerificationSection = async (id) => {
  const response = await axiosInstance.delete(`/VerificationSectionMaster/${encodeURIComponent(id)}`);
  return response.data;
};
